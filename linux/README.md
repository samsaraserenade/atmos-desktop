# Atmos as the desktop on Linux

Log in to Atmos: Atmos's own compositor underneath (`../compositor/`:
Hyprland forked at 0.57.2, Atmos's window bars built in), Atmos fullscreen
on top, nothing else to see. For Arch Linux (plain, installed with `archinstall`), on one
monitor, with an NVIDIA card or without.

How it starts: the boot splash (Plymouth, Atmos's mark) → greetd, which
signs you in without asking → `atmos-session --locked` → Atmos's compositor
with `hyprland.lua` → `atmos-run` → Atmos's lock screen (the same as
Super+L), your password → the AppImage. Logging out comes back to tuigreet,
the login screen, which starts `atmos-session` itself. The tests that need
a compositor run on sway headless (`cloud-test.sh`, for a
machine with no GPU), never a second Hyprland beside a running session.

## Files

| File | Installed as | What it is |
|---|---|---|
| `PKGBUILD`, `atmos-desktop.install` | (the package) | `atmos-desktop`, the Arch package that installs everything below where the table says, Atmos's compositor in `/usr/lib/atmos/compositor` (built from `../compositor/`, or the build `dev-install.sh` made: `ATMOS_COMPOSITOR_PREFIX`), and pulls in what it needs (what the compositor links to, XWayland, greetd, gnome-keyring, PipeWire, the portals, fonts…; no Hyprland from Arch). Built from this checkout by `install.sh` (`ATMOS_SOURCE_DIR`), or for a release from the public repo's tag and the release's AppImage (the AUR; their checksums filled in at release). Upgraded from a package that built the window bars as a Hyprland plugin, it removes what that left in `/var/lib/atmos`. `package.test.cjs` builds it and checks what's in it |
| `install.sh` | (run once) | From this checkout: builds the package and installs it (pacman brings its dependencies), puts the AppImage in `~/.local/share/atmos`, then runs `atmos-setup`; `--dry-run` says what it would do and changes nothing. |
| `atmos-setup` | `/usr/bin/atmos-setup` | Run once by you after the package is in (`install.sh` runs it): greetd as the login screen (gdm, sddm, lightdm or ly switched off), and when the computer starts, greetd's `initial_session`: you, signed in without being asked, onto Atmos's lock screen (`atmos-session --locked`); `--login-screen` puts tuigreet there instead, remembered (a line in greetd's config) until `--lock-screen`. gnome-keyring unlocked by your login password (PAM), NVIDIA's packages and modesetting, Chromium's sandbox checked, and the boot splash: Plymouth's `atmos` theme in `/etc/plymouth/plymouthd.conf` (`UseSimpledrm=1` with an NVIDIA card: its driver isn't in the initramfs, so the splash starts on the firmware's screen and moves to the card's), and `/etc/mkinitcpio.conf.d/atmos-splash.conf`, a drop-in that puts Plymouth's hook after `udev` (or `systemd`) while Plymouth is installed, then `mkinitcpio -P`. The kernel's command line needs `splash`, which is the bootloader's: it says what to add (GRUB: `GRUB_CMDLINE_LINUX_DEFAULT`) and doesn't. What it replaces is kept as `<file>.atmos-backup`; `--dry-run` says what it would do |
| `dev-install.sh` | (run after each change) | Builds the AppImage and Atmos's compositor if their source changed (checking `hyprland.lua` with the compositor's `--verify-config`), runs `install.sh` with them, and says to log out and back in: this working tree, in your Atmos session. The AppImage carries no extension: each is installed from Settings → Extensions. `--personal` (needs `ATMOS_SIGNING_KEY`) also carries, signed, any extension in this checkout, and Settings → Extensions offers their newer versions, applied at a restart |
| `atmos.desktop` | `/usr/share/wayland-sessions/atmos.desktop` | "Atmos" at the login screen: Atmos's compositor |
| `atmos-sway.desktop` | `/usr/share/wayland-sessions/atmos-sway.desktop` | "Atmos (sway)": the same on sway, the emergency session |
| `atmos-session` | `/usr/bin/atmos-session` | `--locked` (greetd's first login at boot) tells `atmos-run` to lock first (`ATMOS_START_LOCKED=1`); without it, a stray one isn't passed on. Starts Atmos's compositor (`/usr/lib/atmos/compositor`, through its `start-hyprland`, its folder first on `PATH`) with Atmos's config; sway with `ATMOS_COMPOSITOR=sway`, or when the compositor isn't installed; NVIDIA's variables; the keyboard layout (below, "Keyboard") as `XKB_DEFAULT_LAYOUT`, `_VARIANT` and `_OPTIONS`, for the compositor and every app (`atmos-session.test.cjs`) |
| `hyprland.lua` | `/usr/share/atmos/hyprland.lua` | Atmos's compositor with nothing of Hyprland's own showing: click to focus, as on Windows (`input.follow_mouse` 2: only a click moves the keyboard, hover and the wheel still reach the window under the pointer; `float_switch_override_focus` 0: crossing onto the desktop window doesn't take it either; Hyprland's own default follows the mouse: `follow_mouse = 1` without the `float_switch_override_focus` line); no gaps, borders, animations, bar or wallpaper; every window floating (the fork has no tiling); Atmos's window fullscreen; only Ctrl+Alt+Delete (log out), Super+L (lock), Super+1, Super+2 and Super+3 (the workspaces), Super+V (clipboard history), Super+Shift+Q (close a window, never Atmos's own), the volume keys (wpctl) and the media keys (to Atmos, for whatever player takes them, told through the compositor: `atmos-control` only where it can't), the snipping tool's keys (Super+Shift+S and Print: an area or a window; Super+Shift+F and Shift+Print: the screen), Super tapped alone (Atmos's launcher; never with another key: `hyprland.test.cjs` checks it), Alt+Tab and Super+Tab (Atmos's switcher and the workspaces), Super and a right-click (the look of what you click), the canvas's (Super and a drag or the wheel, Super+A, Super+0, Super+- and Super+=), and snapping's: Super and the arrows, Super+D, and the left button seen pressed and let go (passed on, for edge drags) kept. Hyprland's Lua config, with the compositor's own functions (`hl.atmos`: the bars, glass, canvas and zoom). It isn't reloaded when it changes: a new one takes effect at the next login. The screen's scale, the taskbar's auto-hide and the cursor's theme and size (`XCURSOR_THEME`/`XCURSOR_SIZE`, XCursor's default at 24 until Settings chooses another) come from `~/.config/atmos/display.conf` (Settings → Desktop: Screen's Scale and Cursor, and Taskbar); the bottom 54 points are kept for Atmos's taskbar (`reserved_area`) unless it hides itself. Every mouse moves raw, as on Windows with "Enhance pointer precision" off: no acceleration (`accel_profile = "flat"`), and one count moves one real pixel at any scale: Hyprland moves the pointer in layout pixels and the flat profile multiplies by 1 + sensitivity, so `sensitivity` is 1/scale − 1 (−0.2 at 125%, −⅓ at 150%), from `display.conf` at login and sent with each new scale from Settings → Desktop |
| `sway.conf` | `/usr/share/atmos/sway.conf` | The same for sway |
| `atmos-lock` | `/usr/bin/atmos-lock` | Locks the screen (hyprlock, or swaylock under sway): Super+L and Atmos's `rev/lock`; `atmos-lock suspend` locks, then sleeps (`rev/sleep`); `atmos-lock wait` locks and returns once it's unlocked (0), else not 0 (`atmos-run` at boot). The locker runs inside a small watcher that tells Atmos `screen-locked` and, once it exits, `screen-unlocked` (a video wallpaper waits meanwhile). Its look is your theme and wallpaper: `~/.config/atmos/lock/look.conf` (which Atmos writes as they change: the colours, the font, the corners, `wallpaper.jpg` beside it, a still of the wallpaper as Atmos shows it) read as text, each value checked, anything missing or wrong Atmos Dark's; given to hyprlock as `$atmos_` variables ahead of `hyprlock.conf`, in a config of its own in `$XDG_RUNTIME_DIR/atmos`. `ATMOS_LOCK_DRY=1` prints that config (`atmos-lock.test.cjs`) |
| `atmos-portal`, `atmos.portal`, `org.freedesktop.impl.portal.desktop.atmos.service` | `/usr/bin/atmos-portal`, `/usr/share/xdg-desktop-portal/portals/atmos.portal`, `/usr/share/dbus-1/services/…` | Atmos Files as the desktop's file chooser: an xdg-desktop-portal FileChooser backend (Python, GObject's Gio; started by D-Bus) that hands every app's Open and Save requests to Atmos on its picker socket (`$XDG_RUNTIME_DIR/atmos/picker.sock`), and to GTK's backend when Atmos isn't there. Unused until Settings → Files → "Pick and save files with Atmos Files" names it in `~/.config/xdg-desktop-portal/<desktop>-portals.conf` (docs/ATMOS_FILES.md, "The file chooser"). `atmos-portal.test.cjs` runs it on a private bus |
| `atmos-control` | `/usr/bin/atmos-control` | Tells the running Atmos `play-pause`, `next`, `previous` (the media keys, for whatever player in Atmos takes them), `snip`, `snip-window`, `snip-screen` (the snipping tool; with `-ready` from `hyprland.lua`'s keys, the pointer already hidden there, so Atmos takes the screen at once), `launcher` (Super tapped alone: the launcher), `clipboard` (Super+V: clipboard history), `switcher-…` and `taskview` (`hyprland.lua`'s keys for Alt+Tab and Task View), `snap-preview-<zone>` / `snap-preview-none` (`hyprland.lua`: a window dragged to the screen's edge, the snap preview over where it would go), `screen-locked` / `screen-unlocked` (`atmos-lock`: a video wallpaper paused meanwhile), `measure-glass` (below, "In the session"), `open-folder <folder>` (a folder another app opens with Atmos Files) or `reload` (`dev-install.sh`: starts a newer AppImage), through its control pipe in `$XDG_RUNTIME_DIR/atmos`. `atmos-control weather` asks Atmos nothing (it works without Atmos running) and prints the weather where the Location service says you are, as one line (`light rain, 12°C`), for a terminal greeting: Open-Meteo asked with only the coordinates, rounded to 2 decimals; kept 30 minutes in `~/.cache/atmos/weather`, a staler line (up to 6 hours) printed at once while it is fetched again in the background; never more than about a second waited; nothing logged. No location, no network or no answer: nothing printed, exit 1, so the caller can show something else. `atmos-control portfolio` prints Finance's total and its 24-hour change (`$12,346 (+1.2%)`), read from `~/.config/atmos/finance/portfolio-summary.json` (Finance writes it as the figures update: the total in dollars, the change, the time, nothing else); nothing printed and exit 1 when it's missing, not exactly that, or more than 15 minutes old, no network, nothing logged. Hidden while `~/.config/atmos/hide-balance` exists (`atmos-control portfolio hide`, `portfolio show`, or `touch` and `rm` it), with `ATMOS_HIDE_BALANCE=1`, or with Finance's Hide balances on |
| `atmos-record`, `atmos-record-label` | `/usr/bin/atmos-record`, `/usr/lib/atmos/atmos-record-label` | The screen recorder: Super+Shift+R (`hyprland.lua`) or `record` in the launcher starts it, and again stops it; `atmos-record start`, `stop` or `status` from a terminal. gpu-screen-recorder takes the screen and encodes it on the graphics card (HEVC, H.264 where the card has no HEVC) at 60 fps and a steady bitrate for the size (8, 12 or 30 Mbit/s), with what the computer plays, into `~/Videos/Recordings`, named after the window in front. Settings → Desktop → Recording keeps the size (1440p, 1080p or the screen's own, never bigger than the screen) and the sound in `~/.config/atmos/recording.conf`, read at each start. `atmos-record-label` (GTK 4, a layer-shell overlay, over a full-screen game too) says "Recording" before it starts and "Saved" after it stops, never during, so it's never in the video. Its log: `~/.local/state/atmos/record.log` |
| `hyprlock.conf` | `/usr/share/atmos/hyprlock.conf` | The lock screen, at Super+L and when the computer starts: your wallpaper frosted under the theme's workspace colour, the time large in the middle (light, in the theme's font) with the date and the weather where you are on one line under it (`atmos-control weather`; the date alone without it), and the password field in glass under them once you type, gone again 2.5 s after it's empty (the theme's tint while it checks, its negative colour when wrong; Enter on nothing isn't a try). Its colours, font, corners and wallpaper are `atmos-lock`'s variables. Nothing fades in |
| `atmos-lock.pam` | `/etc/pam.d/atmos-lock` | The lock screen's PAM service (hyprlock is pointed at it while it's there): your password as at login, and with it gnome-keyring unlocked when it's still locked, as it is when the session started at boot without a password. Kept as you change it (`backup`) |
| `plymouth/` | `/usr/share/plymouth/themes/atmos/` | The boot splash, Plymouth's `atmos` theme (its script plugin): Atmos's mark in the middle of Atmos Dark's workspace colour, about a ninth of the screen's height, its tint breathing behind it (the one thing that moves); a disk's password in a field under it, what the system says small along the bottom. `render.sh` makes its pictures from `atmos-mark.png`, Atmos's logo cropped to the mark, only ever smaller; they're committed, so the package needs no ImageMagick. `atmos-setup` turns it on |
| `atmos-run` | `/usr/bin/atmos-run` | At boot (`atmos-session --locked`) runs `atmos-lock wait` first and starts Atmos once it's unlocked; a lock screen that can't open or goes away without an unlock ends the session (back to tuigreet), said in the log. Keeps Atmos running: started again if it crashes, or at once if it restarts itself (an update; exit 75); quitting Atmos logs out. The first time, with no AppImage in `~/.local/share/atmos` yet, it copies the one a release's package carries (`/usr/lib/atmos/Atmos.AppImage`; never over yours). Atmos's console goes to `~/.local/state/atmos/session.log` (the start before: `session.log.1`), yours alone, to read after a crash; at most 64 MB of it while Atmos runs (looked at every minute: past that its last 16 MB go to `session.log.trimmed` and it starts again; Hyprland's rules' lines name a window by its class and address, never its title). With `libva-nvidia-driver` installed and an NVIDIA card, video is decoded by the GPU: it exports `LIBVA_DRIVER_NAME=nvidia` and `NVD_BACKEND=direct` (your own values kept) and passes `--enable-features=VaapiOnNvidiaGPUs --hardware-video-device-path=/dev/dri/renderD…` (the NVIDIA card's node, found by driver); the log's first line says which, and Atmos's `[gpu] video decoding: …` line what the GPU process loaded. `ATMOS_VAAPI=0` turns it off. A change to it takes effect at the next login (the running one keeps its copy) |
| `cloud-test.sh`, `cloud-test-state.cjs` | (not installed) | The cloud test above |

Atmos starts from a copy unpacked beside it (`unpacked/`, about 300 MB; `atmos-run`, once for each AppImage) rather than through the AppImage's FUSE mount, which took 1,440 ms to the first window against 650 ms; `ATMOS_UNPACK=0` turns that off, and anything unexpected, a crash included, starts the AppImage itself. Atmos itself lives at `~/.local/share/atmos/Atmos.AppImage`, a file you
own, so it updates itself: it downloads the new AppImage, checks it against
the release's signed index, and puts it in place when you quit.

Atmos is started with `--password-store=gnome-libsecret`, and greetd
unlocks gnome-keyring with your login password, so your sign-ins, Finance's
server token and Matrix Chat's keys are encrypted. Without a keyring Atmos
says so at the foot of Settings' list of pages, with its version.

Chromium's sandbox needs unprivileged user namespaces (`atmos-setup` checks
them). Where they're off (linux-hardened, Ubuntu's AppArmor) the AppImage's
launcher starts Atmos with `--no-sandbox`, and a bug in a web page could
then run programs as you. Atmos still starts, but no extension opens web
pages (Atmos Browser's, say) and links go to the system's browser; it says why where a page
would show, at the foot of Settings' list of pages and once in the log. Turn the namespaces
on as `atmos-setup` says, then log out and back in. `cloud-test.sh` runs
the AppImage as root with `--no-sandbox` and loads no web page, so it needs
nothing more.

## In the session

What Atmos does differently when it's the desktop (`ATMOS_SESSION=1`):

- **No window header**, and a **taskbar** along the bottom (54 px): the Atmos button opens the launcher; Atmos's
  apps and every other app's windows, one entry per app; the date and time. Settings → Desktop → Taskbar
  hides it automatically or centres the apps.
- **Every app's window with Atmos's title bar** (drawn by its compositor: `../compositor/hyprland/src/atmos`): the
  app's icon and name, minimise, maximise and close, as Atmos's own windows
  have them, in the theme's colours and glass; dragged to move and snap,
  double-clicked to maximise, the snap layouts on maximise. Apps that draw
  their own (Chrome's and Firefox's tabs, GNOME's header bars) keep theirs.
- **The display scale** (Settings → Desktop → Screen → Scale, 100 to 200%,
  or your own up to 300%), applied
  at once through `hyprctl eval`, and the **mouse** matched to it: no
  acceleration, one count one real pixel at every scale, as on Windows.
- **Keyboard**: the layout the system has (what the Arch installer asked
  for, or `localectl set-keymap`; else US), until Settings → Keyboard →
  Keyboard chooses another layout and variant, which applies at once and
  stays for your next login (`display.conf`: `keyboard-layout de`,
  `keyboard-variant nodeadkeys`). The system's options stay, such as a key
  that switches between two layouts.
- **Fonts**: Settings → Appearance → Font lists the fonts installed
  (fontconfig), JetBrains Mono the default when it's there.
- **The cursor**: one XCursor theme and size for everything in the session
  (Hyprland, Atmos, Steam and its games through XWayland, GTK dialogs):
  `hyprland.lua` sets `XCURSOR_THEME` / `XCURSOR_SIZE` at login, for
  Hyprland, what it starts and D-Bus (the theme Settings chose, at 24
  unless it chose another size; only a theme that's installed, else
  XCursor's default). Settings → Desktop → Screen →
  Cursor lists the themes in `~/.local/share/icons`, `~/.icons` and
  `/usr/share/icons` and the sizes, and changes it at once (`hyprctl
  setcursor`, `gsettings`, and the apps Atmos starts after).
- **Keys**: Super tapped alone (the launcher), Super+Shift+S or
  Print (an area or a window), Super+Shift+F or Shift+Print (the screen),
  Super+V (clipboard history), Super+L (lock),
  Super+1, Super+2 and Super+3 (Atmos's workspace, a second, the games'),
  Alt+Tab (switch windows), Super+Tab (Task View, or a mouse button you
  bind in your own config), Super+Shift+Q (close a pop-up or any window,
  never Atmos's), Super and a right-click (change the look of what you
  click), Super and a drag or a drag of the bare desktop (move the canvas:
  every window with it), Super and the wheel, Super+- and Super+= (zoom
  the canvas), Super+A (every window in view), Super+0 or Esc (back to
  100 %), the volume and media keys, Ctrl+Alt+Delete (log out).
  Settings → Keyboard lists them.
- **Sound**, in the launcher: `volume` sets the volume or mutes it, and
  `output` lists the outputs to play through (speakers, headphones, HDMI, a
  headset: one row per port when a card has several, from PipeWire's
  PulseAudio server, `pactl`); the one chosen becomes the default output,
  the volume and the volume keys then its own.
- **Focus**: click to focus, as on Windows: only a click moves the
  keyboard; hover and the wheel still reach the window under the pointer.
- **Snapping**, as on Windows: drag a window by its title to the screen's
  left or right edge for that half (a corner: a quarter), to the top to
  maximise; a preview shows where it will go. Super+Left/Right/Up/Down
  move it between halves, quarters and maximised (Super+Down from where
  it was minimises it); dragged off, or put back with the keys, it gets
  its size back. Rest the pointer on a window's maximise button for
  the snap layouts. Super+D shows the desktop, and again puts the windows
  back.
- **Windows** (`hyprland.lua`, the shell's groundwork):
  every window floats, as on Windows, Steam's too, and is resized from its edges
  (Hyprland's `resize_on_border`, up to 15 px outside it). **Steam's games**
  (`steam_app_<id>` through Proton; a native game with a class of its own
  added in your own config, below) on workspace 3, floating and centred, never resized by Hyprland; each takes
  you there, and Super+1 comes back. Alt+Tab or Task View away from a
  fullscreen game and back, it stays fullscreen. Atmos keeps a model of every window
  from Hyprland's event socket (`windows.cjs`).
- **The taskbar** is a window of its own, pinned over every other: Atmos's
  apps, then every other app with its icon, one entry per app (an app
  with several windows, Steam say, lists them when clicked), in the order
  you drag them to; an app pinned from its right-click menu stays there
  when it isn't running. A click on a
  window brings it to the front; on the one you're in, minimises it; on a
  minimised one, puts it back. It hides while a game or video is
  fullscreen. Atmos's own window floats over the whole screen, beneath it.
  The launcher (Super) is a window of its own too, standing on the taskbar
  (its field in the taskbar's row, what it lists above), over any app,
  with the keyboard while it's open. **Alt+Tab** switches
  windows as on Windows (hold Alt, Tab or the arrows on, let go or Enter
  to choose, Esc to let go; Alt+` in Atmos's window does the same), and
  **Task View** (Super+Tab, or a mouse button you bind in your own config)
  shows every window as tiles until you choose one (a click, or the arrows
  and Enter) or press Esc. The shell's
  windows (the taskbar, the launcher, the switcher, the flyouts) can't
  be dragged or resized: Hyprland puts them back at once.
  Atmos's apps (Files, the Terminal, an extension's) open as windows of their own, with Atmos's title
  bar (minimise, maximise, close; drag it to move), on the taskbar and in
  Alt+Tab like any app, and they open where you last left them.
  Maximised windows (Atmos's, any app's) fill the screen above the taskbar. Atmos's windows are glass
  like the taskbar (Settings → Appearance: one Blur; an Opacity and a Tint for Bars, the taskbar,
  menus and title bars, and for Windows); `atmos-control measure-glass`
  measures how six of them moving over the wallpaper run on your GPU
  (frame rate, GPU use and power: a toast, and
  `~/.local/state/atmos/glass-measure.json`). If a window ever ends
  up stuck (drawn on top but not taking clicks, off the screen), type
  `restack` in the launcher: every Atmos window is put right, no
  log-out needed. If the taskbar's window stops working, Atmos puts the
  taskbar back inside its own window for the rest of the login, and
  Settings → Desktop says why, with Restart Atmos to try again.
- **Commands**, typed in the launcher and found by their words (`rev/` in
  front still works, and `rev/` alone lists them all): `lock`, `sleep`,
  `logout`, `reboot`, `shutdown` (the last three ask once more),
  `screenshot`, `terminal`, `files`, `find`, `volume`, `output`, `restack`,
  `reload`, and `scale <125|150…>` (the display scale, as Settings →
  Desktop sets it). Everywhere: `settings`, `extensions`, `theme`,
  `font <name>`, `wallpaper [next]`.
- **Apps by name**: type an installed app's name in the launcher
  (`steam`) and Enter starts it, through Hyprland, so it outlives Atmos;
  Steam opens where you are, its games on 3. Read from the apps'
  .desktop files; apps that need a terminal (Terminal=true) aren't listed
  yet.
- **The Terminal**: a login shell per tab.

`~/.config/atmos/display.conf` keeps what Settings → Desktop sets, one line
each: the taskbar's switches (`taskbar-autohide 1`, `taskbar-centre 1`),
Glass's (`liquid-glass 1`: Glass border; `edge-light 1`: Edge light), and Screen's
`scale 1.25`, `cursor-theme Adwaita` and `cursor-size 24`; and Settings →
Keyboard → Keyboard's `keyboard-layout gb`, `keyboard-variant extd`.
`hyprland.lua` and `atmos-session` read it as text at login (never run it).

**Your own config**: `~/.config/hypr/atmos-local.lua`, if you make one,
runs after `hyprland.lua` at each login, as Hyprland's Lua: your own binds
and rules, kept through Atmos's updates. It's in Hyprland's folder rather
than Atmos's, which Atmos and its extensions write to. An error in it is
written to the session's log and stops only it. For example:

```lua
-- A native game (one not run through Proton): on workspace 3, floating, no bar.
atmosGames.add("my-game", "^(mygame)$")
-- A mouse button for Task View (277: BTN_FORWARD; `wev` shows yours).
hl.bind("mouse:277", atmosTaskView)
```

After a change to this folder or Atmos, `./dev-install.sh` puts it in
place. A new `hyprland.lua` takes effect at the next login, never while
you're logged in (autoreload is off), so log out (Ctrl+Alt+Delete) and
back in; when only the AppImage changed it restarts Atmos by itself.

## Installing

Install Arch first, with `archinstall`: no desktop profile, PipeWire for
sound, NetworkManager for the network, and your keyboard layout, language
and time zone, which Atmos takes from the system. Then, signed in at the
text console:

From a release (the package the newest release carries, with Atmos in
it; the AUR's is coming, while the AUR takes no new accounts):

```sh
sudo pacman -Syu
sudo pacman -U https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/atmos-desktop-x86_64.pkg.tar.zst
atmos-setup --dry-run     # read what it will do
atmos-setup
reboot
```

For the boot splash, the kernel's command line needs `splash` (atmos-setup
says so when it hasn't). With GRUB, in `/etc/default/grub`, add it to
`GRUB_CMDLINE_LINUX_DEFAULT`; `GRUB_TIMEOUT_STYLE=hidden` and
`GRUB_TIMEOUT=1` hide GRUB's menu too (Esc as the computer starts shows
it). Then `sudo grub-mkconfig -o` your `grub.cfg` (`/boot/grub/grub.cfg`,
or the EFI partition's when GRUB lives there).

From Atmos's source:

```sh
sudo pacman -S --needed git base-devel
git clone <Atmos's repository> atmos     # or copy this folder over
cd atmos/linux
./install.sh --dry-run ~/Atmos-2.0.0.AppImage   # read what it will do
./install.sh ~/Atmos-2.0.0.AppImage
reboot
```

The computer starts on Atmos's lock screen: your password opens Atmos.
(`atmos-setup --login-screen`: tuigreet asks who you are instead; greetd's
config remembers it by one line of its own, `# atmos-setup: the login
screen when the computer starts (chosen with --login-screen)`, until
`atmos-setup --lock-screen`.)

## When something goes wrong

- **Ctrl+Alt+Delete** ends the session (back to the login screen).
- **Ctrl+Alt+F2** is a text console, whatever is on screen.
- **F3 at the login screen** picks another session: "Atmos (sway)".
- `hyprland.lua` stopping on an error before it binds a key: the
  compositor's emergency keys instead, Super+Q a terminal if you installed
  one (`sudo pacman -S foot`), Super+M to log out. (An error in your
  `atmos-local.lua` stops only it.)
- Atmos crashing five times in a minute stops `atmos-run` and says so.
- NVIDIA: if Atmos's window is black, flickers or video stutters, run it
  through XWayland instead: put `ATMOS_X11=1` in `/etc/environment` and
  sign in again. If the compositor itself misbehaves (an app's title bar
  wrong, say), try "Atmos (sway)", and say what you saw.
- The lock screen at boot didn't open, or something about it is wrong:
  the session ends and tuigreet asks you to sign in as before; the log
  (`~/.local/state/atmos/session.log`) says it. `atmos-setup
  --login-screen` starts at tuigreet from then on.
- Your keyring still asks for its password after the lock screen at boot:
  `/etc/pam.d/atmos-lock` is missing or changed (`pacman -Qkk
  atmos-desktop`), or the keyring's password isn't your login password.
- The splash: Esc during it shows the boot's text. To take it out, delete
  `/etc/mkinitcpio.conf.d/atmos-splash.conf`, run `sudo mkinitcpio -P`, and
  take `splash` out of the kernel's command line.
- Undo: `sudo pacman -R atmos-desktop`, `sudo systemctl disable greetd`,
  the splash as above, and put back each `<file>.atmos-backup` atmos-setup
  left.

