# Standalone Atmos Files

The `linux/atmos-files-standalone/` directory runs **Atmos Files** on its own,
without the Atmos session or compositor: one Electron window, the Files
window, on KDE Plasma (or another desktop). It is a fork helper, separate
from the upstream Atmos desktop package.

## What it installs

| Installed path | Source | What it does |
|---|---|---|
| `~/.local/bin/atmos-files` | `atmos-files` | Launcher, updater, rollback, status and uninstall commands |
| `~/.local/share/atmos-files/files-standalone.js` | `files-standalone.js` | Electron main entry: one window, own profile, window state, CLI targets |
| `~/.local/share/atmos-files/filemanager1-dbus.py` | `filemanager1-dbus.py` | `org.freedesktop.FileManager1` service for `ShowFolders`, `ShowItems` and `ShowItemProperties` |
| `~/.local/share/atmos-files/atmos-files-icon.png` | `atmos-files-icon.png` | AppImage and window icon |
| `~/.local/share/atmos-files/patch-files-*.py`, `patches/` | same names | Local patches applied to each extracted release |
| `~/.local/share/applications/atmos-files.desktop` | `templates/atmos-files.desktop.in` | Application entry registering `inode/directory` |
| `~/.local/share/dbus-1/services/org.freedesktop.FileManager1.service` | `templates/org.freedesktop.FileManager1.service.in` | D-Bus activation for the file manager service |
| `~/.local/share/icons/hicolor/scalable/apps/atmos-files.svg` | `atmos-files.svg` | Launcher icon |
| `~/.config/systemd/user/atmos-files-update.{service,timer}` | `templates/atmos-files-update.service.in`, `templates/atmos-files-update.timer` | Checks GitHub Releases twice a day and updates the extracted version |

## Install

```sh
linux/atmos-files-standalone/install.sh
systemctl --user daemon-reload
systemctl --user enable --now atmos-files-update.timer
update-desktop-database ~/.local/share/applications
kbuildsycoca6 --noincremental
xdg-mime default atmos-files.desktop inode/directory
atmos-files update --force
```

The installer only copies files. Selecting Atmos Files as the default file
manager, reloading the desktop database and fetching the first release are
left as explicit steps so an existing file manager keeps working until then.

## Commands

```sh
atmos-files [path|file://URI ...] [--select <file>]   # open a folder/file, or add to the running window
atmos-files update [--notify] [--force]
atmos-files rollback
atmos-files status
atmos-files uninstall
```

- `--select` asks the running window to show the file's folder and select it
  (used by `ShowItems` and `ShowItemProperties`).
- `update` reads `<release-base>/index.json`, downloads the Linux x64
  AppImage, checks its SHA-256, extracts it with `--appimage-extract`, appends
  the local patches, rewrites `package.json` to start `core/files-standalone.js`
  and atomically switches the `current` symlink. The previous version stays
  available for `rollback`.
- `uninstall` removes the installed files and stops the update timer;
  preferences in `~/.config/atmos-files` are kept.

`RELEASE_BASE` in `atmos-files` points to the upstream `desktop-latest`
release. The launcher clears `APPDIR`, `APPIMAGE`, `ARGV0` and `OWD` before
starting the extracted Electron binary so an AppImage environment cannot leak
into the standalone process. It is also passed `--ozone-platform-hint=auto`.

## Local patches

Until the individual pull requests land upstream, `atmos-files update` applies
these patches to every downloaded release:

| Patch | Change |
|---|---|
| `patch-files-app.py` | Double-clicked images open in the desktop default image viewer; videos stay in Atmos Viewer |
| `patch-files-open.py` | AppImage files open with their registered installer instead of being refused as programs |
| `patch-files-terminal.py` | **Open Terminal Here** in the folder background menu (Konsole or Alacritty) |
| `patches/atmos-bitlocker.patch` | Locked BitLocker volumes are offered in the sidebar and unlocked before mounting |

A local patch that no longer applies makes the update fail before switching
`current`, so a half-patched release is never activated. These patches mirror
the `pr/*` branches in this fork; remove the corresponding script when its
change is part of the released AppImage.

## Profile and state

- Chromium/Electron profile: `~/.config/atmos-files` (preferences, window
  state, caches). On first start `files-prefs.json` turns on the right-hand
  preview panel.
- Extracted releases: `~/.local/share/atmos-files/versions/<version>` with
  `current` symlinked to the active one.
- Logs: `~/.local/share/atmos-files/update.log` and `app.log`.

## Tests

`linux/tests/atmos-files-standalone.test.cjs` (run by `npm run test:linux`)
checks the launcher and D-Bus script syntax, renders the installer into a
temporary home, verifies every installed file and the substituted paths, and
confirms that `atmos-files --fg` clears AppImage variables before starting a
version.
