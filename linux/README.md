# Atmos on Linux

Everything that turns Atmos into your desktop on Arch: the login, the lock
screen, the compositor's config and the package. To install Atmos, see
[docs/INSTALL.md](../docs/INSTALL.md).

How it starts:

1. The boot splash
2. greetd signs you in and runs `atmos-session`, which starts the compositor
   with `hyprland.lua`
3. `atmos-run` opens the lock screen, then Atmos once you're in

Logging out brings you to the login screen (tuigreet).

## When something goes wrong

- **Ctrl+Alt+Delete** asks whether to lock, sleep, restart, shut down or log out. Pressed again, it logs you out at once, even if Atmos is stuck.
- **Ctrl+Alt+F2** is a text console, whatever is on screen.
- **A window is stuck:** type `restack` in the launcher.
- **The desktop crashed:** it comes back by itself, locked if it was, and offers to open your apps again. After three crashes in a minute you're back at the login screen.
- **Atmos crashed:** it starts again by itself, and stops after five crashes
  in a minute. The log is `~/.local/state/atmos/session.log`.
- **Black window, flickering or stuttering video (NVIDIA):** put `ATMOS_X11=1`
  in `/etc/environment` and log in again. If it's only video, try
  `ATMOS_VAAPI=0`.
- **The compositor's config has an error:** you get its emergency keys.
  Super+Q opens a terminal (if `foot` is installed) and Super+M logs out.
- **The lock screen doesn't open at boot:** you land on the login screen
  instead. `atmos-setup --login-screen` always starts there;
  `atmos-setup --lock-screen` goes back.
- **Your keyring still asks for a password:** it isn't the same as your login
  password, or `/etc/pam.d/atmos-lock` changed (`pacman -Qkk atmos-desktop`).
- **Atmos says the sandbox is off:** Chromium's sandbox needs unprivileged user
  namespaces. `atmos-setup` says how to turn them on. Until then, extensions
  can't open web pages.

To remove Atmos:

```sh
sudo systemctl disable greetd
sudo pacman -R atmos-desktop
sudo rm /etc/mkinitcpio.conf.d/atmos-splash.conf
sudo mkinitcpio -P
```

Then take `splash` off the kernel's command line, and put back any
`<file>.atmos-backup` that `atmos-setup` left beside a file it replaced.

## Your own config

Make `~/.config/hypr/atmos-local.lua`. It runs after `hyprland.lua` at each
login, and updates never touch it. An error in it goes to the log and stops
nothing else.

```lua
-- A native game (not through Proton): workspace 3, floating, no title bar.
atmosGames.add("my-game", "^(mygame)$")
-- A mouse button for the workspaces (`wev` shows a button's number).
hl.bind("mouse:277", atmosWorkspaces)
-- Or for Alt+Tab's windows, open until you choose one.
-- hl.bind("mouse:277", atmosSwitcher.open)
-- The middle button pastes the selected text, as elsewhere on Linux.
-- hl.config({ misc = { middle_click_paste = true } })
```

What you choose in Settings is kept in `~/.config/atmos/display.conf`.

## Files

| File | What it does |
|---|---|
| `PKGBUILD`, `atmos-desktop.install` | The `atmos-desktop` package |
| `install.sh` | Builds the package from this clone and installs it. `--dry-run` only shows the plan |
| `dev-install.sh` | Builds what you changed and installs it. Log out and back in to run it |
| `atmos-setup` | Run once after installing: greetd, the keyring, NVIDIA and the boot splash |
| `atmos-session`, `atmos.desktop` | Starts the compositor at login |
| `atmos-run` | Starts Atmos and keeps it running |
| `atmos` | Atmos from a terminal (`atmos theme dark`) |
| `hyprland.lua` | The compositor's config: keys, windows, mouse and screen. Changes apply at the next login |
| `atmos-lock`, `hyprlock.conf`, `atmos-lock.pam` | The lock screen, in your theme |
| `atmos-control` | Tells the running Atmos what a key was pressed for |
| `atmos-portal`, `atmos.portal`, `org.freedesktop.*` | Lets other apps pick files with Atmos Files |
| `atmos-record`, `atmos-record-label` | The screen recorder |
| `atmos-extension*` | Opens `.atmos` files with Atmos |
| `atmos-coredump.conf`, `atmos-journald.conf` | Keep crash dumps and logs small |
| `plymouth/`, `cursors/` | The boot splash and the cursor |

Atmos itself is `~/.local/share/atmos/Atmos.AppImage`. You own the file, so
Atmos can update itself.
