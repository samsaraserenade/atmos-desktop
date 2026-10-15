# Atmos as the desktop on Linux

Log in to Atmos: Hyprland underneath, Atmos fullscreen on top, nothing
else to see. For Arch Linux (plain, installed with `archinstall`), on one
monitor, with an NVIDIA card or without.

How it starts: greetd and tuigreet → `atmos-session` → Hyprland with
`hyprland.lua` → `atmos-run` → the AppImage. Made for Hyprland 0.56. The
tests that need a compositor run on sway headless (`cloud-test.sh`, for a
machine with no GPU), never a second Hyprland beside a running session.

## Files

| File | Installed as | What it is |
|---|---|---|
| `PKGBUILD`, `atmos-desktop.install`, `atmos-bars.hook` | (the package) | `atmos-desktop`, the Arch package that installs everything below where the table says, and pulls in what it needs (Hyprland, greetd, gnome-keyring, PipeWire, the portals, fonts…). Built from this checkout by `install.sh` (`ATMOS_SOURCE_DIR`), or for a release from the public repo's tag and the release's AppImage (the AUR; their checksums filled in at release). As it installs or upgrades it builds the window bars (`atmos-bars/`) for the Hyprland here; its hook builds them again after each Hyprland update. `package.test.cjs` builds it and checks what's in it |
| `install.sh` | (run once) | From this checkout: builds the package and installs it (pacman brings its dependencies), puts the AppImage in `~/.local/share/atmos`, then runs `atmos-setup`; `--dry-run` says what it would do and changes nothing. |
| `atmos-setup` | `/usr/bin/atmos-setup` | Run once by you after the package is in (`install.sh` runs it): greetd as the login screen (gdm, sddm, lightdm or ly switched off), gnome-keyring unlocked by your login password (PAM), NVIDIA's packages and modesetting, Chromium's sandbox checked. What it replaces is kept as `<file>.atmos-backup`; `--dry-run` says what it would do |
| `dev-install.sh` | (run after each change) | Builds the AppImage if the source changed, runs `install.sh` with it, and says to log out and back in: this working tree, in your Atmos session. A release build carries Atmos Browser alone; the other official extensions are the signed packages installed in `~/.config/atmos`, so a change to one reaches your PC with `--personal` (needs `ATMOS_SIGNING_KEY`): it carries them all, signed, and Settings → Extensions offers the newer versions, applied at a restart |
| `atmos.desktop` | `/usr/share/wayland-sessions/atmos.desktop` | "Atmos" at the login screen |
| `atmos-sway.desktop` | `/usr/share/wayland-sessions/atmos-sway.desktop` | "Atmos (sway)": the same on sway, the fallback |
| `atmos-session` | `/usr/bin/atmos-session` | Starts Hyprland (through `start-hyprland`) with Atmos's config, or sway with `ATMOS_COMPOSITOR=sway`; NVIDIA's variables; the keyboard layout (below, "Keyboard") as `XKB_DEFAULT_LAYOUT`, `_VARIANT` and `_OPTIONS`, for the compositor and every app (`atmos-session.test.cjs`) |
| `hyprland.lua` | `/usr/share/atmos/hyprland.lua` | Hyprland with nothing of its own showing: click to focus, as on Windows (`input.follow_mouse` 2: only a click moves the keyboard, hover and the wheel still reach the window under the pointer; `float_switch_override_focus` 0: crossing onto the tiled desktop window doesn't take it either; Hyprland's own default follows the mouse: `follow_mouse = 1` without the `float_switch_override_focus` line); no gaps, borders, animations, bar or wallpaper; Atmos's window fullscreen, its pop-ups floating; only Ctrl+Alt+Delete (log out), Super+L (lock), Super+Shift+Q (close a window, never Atmos's own) the volume keys (wpctl; Atmos shows the volume on its taskbar) and the media keys (to Atmos's Now Playing, through `atmos-control`) the snipping tool's keys (Super+Shift+S and Print: an area or a window; Super+Shift+F and Shift+Print: the screen) Super tapped alone (Atmos's command bar; never with another key: `hyprland.test.cjs` checks it), and snapping's: Super and the arrows, Super+D, and the left button seen pressed and let go (passed on, for edge drags) kept. Hyprland's Lua config (0.56+; 0.57 drops `.conf`). It isn't reloaded when it changes: a new one takes effect at the next login. The screen's scale, the taskbar's auto-hide and the cursor's theme and size (`XCURSOR_THEME`/`XCURSOR_SIZE`, BreezeX-Dark at 24 by default) come from `~/.config/atmos/display.conf` (Settings → Display, Settings → Appearance → Cursor); the bottom 54 points are kept for Atmos's taskbar (`reserved_area`) unless it hides itself. Every mouse moves raw, as on Windows with "Enhance pointer precision" off: no acceleration (`accel_profile = "flat"`), and one count moves one real pixel at any scale: Hyprland moves the pointer in layout pixels and the flat profile multiplies by 1 + sensitivity, so `sensitivity` is 1/scale − 1 (−0.2 at 125%, −⅓ at 150%), from `display.conf` at login and sent with each new scale from Settings → Display |
| `sway.conf` | `/usr/share/atmos/sway.conf` | The same for sway |
| `atmos-lock` | `/usr/bin/atmos-lock` | Locks the screen (hyprlock, or swaylock under sway): Super+L and Atmos's `rev/lock`; `atmos-lock suspend` locks, then sleeps (`rev/sleep`). The locker runs inside a small watcher that tells Atmos `screen-locked` and, once it exits, `screen-unlocked` (a video wallpaper waits meanwhile) |
| `atmos-portal`, `atmos.portal`, `org.freedesktop.impl.portal.desktop.atmos.service` | `/usr/bin/atmos-portal`, `/usr/share/xdg-desktop-portal/portals/atmos.portal`, `/usr/share/dbus-1/services/…` | Atmos Files as the desktop's file chooser: an xdg-desktop-portal FileChooser backend (Python, GObject's Gio; started by D-Bus) that hands every app's Open and Save requests to Atmos on its picker socket (`$XDG_RUNTIME_DIR/atmos/picker.sock`), and to GTK's backend when Atmos isn't there. Unused until Settings → Panels → Atmos Files → "Pick and save files with Atmos Files" names it in `~/.config/xdg-desktop-portal/<desktop>-portals.conf` (docs/ATMOS_FILES.md, "The file chooser"). `atmos-portal.test.cjs` runs it on a private bus |
| `atmos-control` | `/usr/bin/atmos-control` | Tells the running Atmos `play-pause`, `next`, `previous` (the media keys: Now Playing), `snip`, `snip-window`, `snip-screen` (the snipping tool; with `-ready` from `hyprland.lua`'s keys, the pointer already hidden there, so Atmos takes the screen at once), `launcher` (Super tapped alone: the command bar), `snap-preview-<zone>` / `snap-preview-none` (`hyprland.lua`: a window dragged to the screen's edge, the snap preview over where it would go), `screen-locked` / `screen-unlocked` (`atmos-lock`: a video wallpaper paused meanwhile) or `reload`. `atmos-control weather` asks Atmos nothing (it works without Atmos running) and prints the weather where the Location service says you are, as one line (`light rain, 12°C`), for a terminal greeting: Open-Meteo asked with only the coordinates, rounded to 2 decimals; kept 30 minutes in `~/.cache/atmos/weather`, a staler line (up to 6 hours) printed at once while it is fetched again in the background; never more than about a second waited; nothing logged. No location, no network or no answer: nothing printed, exit 1, so the caller can show something else. `atmos-control portfolio` prints Finance's total and its 24-hour change (`$12,346 (+1.2%)`), read from `~/.config/atmos/finance/portfolio-summary.json` (Finance writes it as the figures update: the total in dollars, the change, the time, nothing else); nothing printed and exit 1 when it's missing, not exactly that, or more than 15 minutes old, no network, nothing logged. Hidden while `~/.config/atmos/hide-balance` exists (`atmos-control portfolio hide`, `portfolio show`, or `touch` and `rm` it), with `ATMOS_HIDE_BALANCE=1`, or with Finance's Hide balances on (`dev-install.sh`: starts a newer AppImage), through its control pipe in `$XDG_RUNTIME_DIR/atmos` |
| `atmos-bars/` | `/var/lib/atmos/atmos-bars.so` (its source in `/usr/share/atmos/atmos-bars`, the pacman hook in `/usr/share/libalpm/hooks/atmos-bars.hook`) | Atmos's title bar on every app's window: a Hyprland plugin of Atmos's own, built as the package installs against the Hyprland installed, and again by pacman after each Hyprland update; `hyprland.lua` loads it only into the Hyprland it was built for. Not on apps that draw their own bar, on Atmos's own windows, Steam or games. Its own README says what it draws and does; `ATMOS_BARS=0` turns it off |
| `hyprlock.conf` | `/usr/share/atmos/hyprlock.conf` | The lock screen: Atmos's dark colour, the time, the password field |
| `atmos-run` | `/usr/bin/atmos-run` | Keeps Atmos running: started again if it crashes, or at once if it restarts itself (an update; exit 75); quitting Atmos logs out. The first time, with no AppImage in `~/.local/share/atmos` yet, it copies the one a release's package carries (`/usr/lib/atmos/Atmos.AppImage`; never over yours). Atmos's console goes to `~/.local/state/atmos/session.log` (the start before: `session.log.1`), yours alone, to read after a crash. With `libva-nvidia-driver` installed and an NVIDIA card, video is decoded by the GPU: it exports `LIBVA_DRIVER_NAME=nvidia` and `NVD_BACKEND=direct` (your own values kept) and passes `--enable-features=VaapiOnNvidiaGPUs --hardware-video-device-path=/dev/dri/renderD…` (the NVIDIA card's node, found by driver); the log's first line says which, and Atmos's `[gpu] video decoding: …` line what the GPU process loaded. `ATMOS_VAAPI=0` turns it off. A change to it takes effect at the next login (the running one keeps its copy) |
| `cloud-test.sh`, `cloud-test-state.cjs` | (not installed) | The cloud test above |

Atmos itself lives at `~/.local/share/atmos/Atmos.AppImage`, a file you
own, so it updates itself: it downloads the new AppImage, checks it against
the release's signed index, and puts it in place when you quit.

Atmos is started with `--password-store=gnome-libsecret`, and greetd
unlocks gnome-keyring with your login password, so your sign-ins, Finance's
server token and Matrix Chat's keys are encrypted. Without a keyring Atmos
says so at the top of Settings, under its version.

Chromium's sandbox needs unprivileged user namespaces (`atmos-setup` checks
them). Where they're off (linux-hardened, Ubuntu's AppArmor) the AppImage's
launcher starts Atmos with `--no-sandbox`, and a bug in a web page could
then run programs as you. Atmos still starts, but Atmos Browser opens no
web pages and links go to the system's browser; it says why where a page
would show, at the top of Settings and once in the log. Turn the namespaces
on as `atmos-setup` says, then log out and back in. `cloud-test.sh` runs
the AppImage as root with `--no-sandbox` and loads no web page, so it needs
nothing more.

## In the session

What Atmos does differently when it's the desktop (`ATMOS_SESSION=1`):

- **No window header**, and a **taskbar** along the bottom (the sidebar's
  footer, 54 px): ATMOS opens the command bar; the open panels as icons
  (right- or middle-click closes one); Network, Volume, Notifications,
  Settings and the clock with a calendar. Settings → Display → Taskbar
  hides it automatically or centres the panels.
- **Every app's window with Atmos's title bar** (`atmos-bars/`): the
  app's icon and name, minimise, maximise and close, as Atmos's own windows
  have them, in the theme's colours and glass; dragged to move and snap,
  double-clicked to maximise, the snap layouts on maximise. Apps that draw
  their own (Chrome's and Firefox's tabs, GNOME's header bars) keep theirs.
- **The display scale** (Settings → Display → Scale, 100 to 200%), applied
  at once through `hyprctl eval`, and the **mouse** matched to it: no
  acceleration, one count one real pixel at every scale, as on Windows.
- **Keyboard**: the layout the system has (what the Arch installer asked
  for, or `localectl set-keymap`; else US), until Settings → Hotkeys →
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
  XCursor's default). Settings → Appearance →
  Cursor lists the themes in `~/.local/share/icons`, `~/.icons` and
  `/usr/share/icons` and the sizes, and changes it at once (`hyprctl
  setcursor`, `gsettings`, and the apps Atmos starts after).
- **Keys**: Super tapped alone (the command bar), Super+L (lock),
  Super+1, Super+2 and Super+3 (Atmos's workspace, a second, the games'), Super+Shift+S or
  Print (an area or a window), Super+Shift+F or Shift+Print (the screen),
  Super+Shift+Q (close a window, never Atmos's), the volume and media keys,
  Ctrl+Alt+Delete (log out). Settings → Hotkeys lists them.
- **Sound**: the taskbar's volume opens a flyout with the slider, mute and
  the outputs to play through (speakers, headphones, HDMI, a headset: one
  row per port when a card has several, from PipeWire's PulseAudio server,
  `pactl`); a row chosen becomes the default output, the volume and the
  volume keys then its own.
- **Focus**: click to focus, as on Windows: only a click moves the
  keyboard; hover and the wheel still reach the window under the pointer.
- **Snapping**, as on Windows: drag a window by its title to the screen's
  left or right edge for that half (a corner: a quarter), to the top to
  maximise; a preview shows where it will go. Super+Left/Right/Up/Down
  move it between halves, quarters and maximised (Super+Down from where
  it was minimises it); dragged off, or put back with the keys, it gets
  its size back. Rest the pointer on an Atmos window's maximise button for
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
  panels, then every other app with its icon, one entry per app (an app
  with several windows, Steam say, lists them when clicked). A click on a
  window brings it to the front; on the one you're in, minimises it; on a
  minimised one, puts it back. It hides while a game or video is
  fullscreen. Atmos's own window floats, maximised, beneath it.
  The command bar (Super) is a window of its own too, above the taskbar,
  over any app, with the keyboard while it's open. **Alt+Tab** switches
  windows as on Windows (hold Alt, Tab or the arrows on, let go or Enter
  to choose, Esc to let go; Alt+` in Atmos's window does the same), and
  **Task View** (Super+Tab, or a mouse button you bind in your own config)
  shows every window as tiles until you choose one (a click, or the arrows
  and Enter) or press Esc. The shell's
  windows (the taskbar, the bar, the switcher, the taskbar's flyouts) can't
  be dragged or resized: Hyprland puts them back at once.
  The Terminal and Finance open as windows of their own, with Atmos's title
  bar (minimise, maximise, close; drag it to move), on the taskbar and in
  Alt+Tab like any app, and they open where you last left them.
  Maximised windows (Atmos's, any app's) fill the screen beside the taskbar
  and a shown sidebar, and the sidebar stays drawn. Panel windows are glass
  like the taskbar (Settings → Appearance → Glass: their blur and opacity,
  and Glass Windows to make them solid); `atmos-control measure-glass`
  measures how six of them moving over the wallpaper run on your GPU
  (frame rate, GPU use and power: a toast, and
  `~/.local/state/atmos/glass-measure.json`). If a window ever ends
  up stuck (drawn on top but not taking clicks, off the screen), type
  `rev/restack` in the command bar: every Atmos window is put right, no
  log-out needed.
  Settings → Display → "The taskbar as a window of its own" turns this off
  (the taskbar back inside Atmos's window) from the next start.
- **Commands**: `rev/lock`, `rev/sleep`, `rev/logout`, `rev/reboot`,
  `rev/shutdown`, `rev/screenshot`, `rev/terminal`, `rev/reload`, and
  `rev/scale <125|150…>` (the display scale, as Settings → Display sets it).
  Everywhere: `rev/theme`, `rev/font <name>`, `rev/wallpaper [next]`.
- **Apps by name**: type an installed app's name in the command bar
  (`steam`) and Enter starts it, through Hyprland, so it outlives Atmos;
  Steam opens where you are, its games on 3. Read from the apps'
  .desktop files; apps that need a terminal (Terminal=true) aren't listed
  yet.
- **The Terminal panel**: a login shell per tab.

`~/.config/atmos/display.conf` keeps what Settings → Display chose, one
line each: `scale 1.25`, `taskbar-autohide 1`, `taskbar-centre 1`,
`shell-windows 0`, and what Settings → Appearance → Cursor chose:
`cursor-theme Adwaita`, `cursor-size 24`; and Settings → Hotkeys →
Keyboard's `keyboard-layout gb`, `keyboard-variant extd`.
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
sudo pacman -U https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/atmos-desktop-x86_64.pkg.tar.zst
atmos-setup --dry-run     # read what it will do
atmos-setup
reboot
```

From Atmos's source:

```sh
sudo pacman -S --needed git base-devel
git clone <Atmos's repository> atmos     # or copy this folder over
cd atmos/linux
./install.sh --dry-run ~/Atmos-1.0.0.AppImage   # read what it will do
./install.sh ~/Atmos-1.0.0.AppImage
reboot
```

At the login screen (tuigreet) sign in; the session is Atmos.

## When something goes wrong

- **Ctrl+Alt+Delete** ends the session (back to the login screen).
- **Ctrl+Alt+F2** is a text console, whatever is on screen.
- **F3 at the login screen** picks another session: "Atmos (sway)", or
  plain Hyprland (with a terminal if you installed one: `sudo pacman -S
  foot`).
- Atmos crashing five times in a minute stops `atmos-run` and says so.
- NVIDIA: if Atmos's window is black, flickers or video stutters, run it
  through XWayland instead: put `ATMOS_X11=1` in `/etc/environment` and
  sign in again. If Hyprland itself misbehaves, try "Atmos (sway)".
- An app's title bar wrong, or Hyprland unhappy after an update: put
  `ATMOS_BARS=0` in `/etc/environment` and sign in again (apps then have
  no bar, as before), and say what you saw. The session's log
  (`~/.local/state/atmos/session.log`) says when the bars weren't loaded
  and why (`[bars] …`).
- Undo: `sudo pacman -R atmos-desktop`, `sudo systemctl disable greetd`,
  and put back each `<file>.atmos-backup` atmos-setup left.

