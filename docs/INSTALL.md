# Installing Atmos

The short version is in the [README](../README.md#install). This page has the details.

## What the installer does

   curl -fsSL https://raw.githubusercontent.com/samsaraserenade/atmos-desktop/desktop/install.sh -o install.sh
   bash install.sh
   ```

3. **Restart.** The computer starts on Atmos's lock screen, and your
   password opens Atmos.

The installer goes through five stages, and changes nothing before the
fourth:

| Stage | What happens |
|---|---|
| **Check** | It looks at the computer and says what it found: Arch, your account and sudo, the release, room on the disk, the graphics card and its driver, sound, the login screen there now, Chromium's sandbox. Anything in the way stops it here, with what to do. |
| **Choose** | Two questions, with the arrow keys: what the computer starts on (Atmos's lock screen, or a login screen), and a web browser to install beside Atmos (Firefox, Chromium or none; Atmos has none of its own). |
| **Review** | Every step it is about to take, with the commands. Enter goes on; `q` leaves with nothing changed. |
| **Install** | `sudo pacman -Syu`; the `atmos-desktop` package, downloaded and checked against the release's SHA-256, then `sudo pacman -U` (it brings Atmos's own compositor, greetd, PipeWire, the keyring, the portals and fonts); `atmos-setup` (greetd as the login screen, your keyring unlocked when you log in, NVIDIA's settings, the boot splash). Each step shows as it runs; all of it is written to `~/.local/state/atmos/install.log`. |
| **Done** | The keys to know, what to do if something is wrong, how to remove it, and Enter to restart. |

It never touches disks, partitions, the bootloader or your files, and each
system file it replaces is kept beside it as `<file>.atmos-backup`. Run it
again any time to update or repair: what is done is skipped.

`bash install.sh --dry-run` checks, asks and shows the plan, and stops
there. `bash install.sh --demo` plays the whole of it on a made-up
computer, without the network or your password. `--yes` asks nothing
(`--login-screen`, `--browser <firefox|chromium|none>` give the answers);
`--help` lists the rest.

## Don't have Arch yet?

Atmos's installer never touches a disk, so Arch goes on first, with Arch's
own installer. About fifteen minutes:

1. Download the ISO from [archlinux.org/download](https://archlinux.org/download/)
   and write it to a USB stick (on Windows, Rufus or balenaEtcher; on
   Linux, `dd` or GNOME Disks).
2. Start the computer from the stick. For Wi-Fi, `iwctl` connects
   (`station wlan0 connect <your network>`); a cable needs nothing.
3. Run `archinstall` and set these, leaving the rest as it is offered:

   | In archinstall | Choose |
   |---|---|
   | Disk configuration | The disk Arch is to have. **This erases it**: copy anything you want to keep off it first. |
   | Profile | Minimal (no desktop: Atmos is the desktop) |
   | Graphics driver | NVIDIA's open driver with an NVIDIA card; otherwise as offered |
   | Audio | PipeWire |
   | Network configuration | NetworkManager |
   | User account | Yourself, as a superuser (sudo) |
   | Locales, Timezone | Your keyboard layout, language and time zone: Atmos takes them from here |

4. Install, restart without the stick, and sign in at the text console.
   That is where Atmos's installer runs (step 2 in the [README](../README.md#install)). On Wi-Fi, `nmtui`
   connects first.

## By hand

The same as the installer, in three commands:

```sh
sudo pacman -Syu
sudo pacman -U https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/atmos-desktop-x86_64.pkg.tar.zst
atmos-setup          # atmos-setup --dry-run says what it will do first
```

For the boot splash, add `splash` to the kernel's command line (with GRUB,
`GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then `grub-mkconfig`);
the installer and `atmos-setup` say so when it isn't there.

(The AUR's `atmos-desktop` is coming: the AUR isn't taking new accounts
just now.)

## If something goes wrong

What the session does, its keys, and what to do if something goes wrong
(Ctrl+Alt+F2 is always a text console; "Atmos (sway)" at the login screen
is a fallback): [linux/README.md](../linux/README.md). From a clone of this
repository, `linux/install.sh` does the same as the package.

## Updates

Atmos updates itself: when a newer Atmos is out, it downloads it in the
background, checks it against the release's signed index, and puts it in
place when you quit Atmos (or at once, from "Restart to update" at the foot
of Settings' pages). Your settings and extensions stay, in `~/.config/atmos`.
"Update Atmos automatically" there turns it off; Atmos then only says a new
version is available. The session's own files (`atmos-desktop`: the
login session, the compositor and its config, the helpers) change less often; when a
release says they did, run the same `sudo pacman -U` line again.
