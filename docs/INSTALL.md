# Installing Atmos

The short version is in the [README](../README.md#install). This page has the details.

## What the installer does

The installer goes through five stages, and changes nothing before the
fourth:

| Stage | What happens |
|---|---|
| **Check** | It looks at the computer and says what it found: Arch, your account and sudo, the release, room on the disk, the graphics card and its driver, sound, the login screen there now, Chromium's sandbox. Anything in the way stops it here, with what to do. |
| **Choose** | Two questions, with the arrow keys: what the computer starts on (Atmos's lock screen, with you signed in behind it, or a login screen), and a web browser to install beside Atmos (Firefox, Chromium or none; Atmos has none of its own). |
| **Review** | Every step it is about to take, with the commands. Enter goes on; `q` leaves with nothing changed. |
| **Install** | The `atmos-desktop` package, downloaded and checked against Atmos's signature (it stops if it can't check, or if it isn't Atmos's); then `sudo pacman -Syu --noconfirm` with that package in it, so Arch and Atmos are updated together or not at all (it brings Atmos's own compositor, greetd, PipeWire, the keyring, the portals and fonts); `atmos-setup` (greetd as the login screen, your keyring unlocked when you log in, NVIDIA's settings, the boot splash). Each step shows as it runs; all of it is written to `~/.local/state/atmos/install.log`. |
| **Done** | The keys to know, what to do if something is wrong, how to remove it, and Enter to restart. |

Two limits come with the package, for the whole system: logs keep at most
500 MB, and a crash dump at most 256 MB (2 GB of them in all). They are
`/usr/lib/systemd/journald.conf.d/` and `coredump.conf.d/` files; your own in
`/etc/systemd/` win.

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

For a first install (to update, use the installer). The two checks say `Signature Verified
Successfully` and `OK`; a failed one stops before anything is installed.

```sh
sudo pacman -Syu
curl -fL --remote-name-all https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/{atmos-desktop-x86_64.pkg.tar.zst,SHA256SUMS,SHA256SUMS.sig}
printf -- '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAg4LLhaVwNQP+D52BhDLp2d7FYoAZWq1edC2rmeKqxeE=\n-----END PUBLIC KEY-----\n' > atmos.pem
openssl pkeyutl -verify -pubin -inkey atmos.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig &&
  sha256sum -c --ignore-missing SHA256SUMS &&
  sudo pacman -U ./atmos-desktop-x86_64.pkg.tar.zst
atmos-setup          # atmos-setup --dry-run says what it will do first
```

For the boot splash, add `splash` to the kernel's command line; the installer
and `atmos-setup` say so when it isn't there. With GRUB, add it to
`GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then run
`sudo grub-mkconfig -o /boot/grub/grub.cfg` (or wherever your `grub.cfg` is).
`GRUB_TIMEOUT_STYLE=hidden` and `GRUB_TIMEOUT=1` hide GRUB's menu too.

(The AUR's `atmos-desktop` is coming: the AUR isn't taking new accounts
just now.)

## If something goes wrong

See [linux/README.md](../linux/README.md#when-something-goes-wrong).
Ctrl+Alt+F2 is always a text console. From a clone of this
repository, `linux/install.sh` does the same as the package.

## Removing Atmos

Save your work, then press Ctrl+Alt+F2 and log in there: this removes the
desktop you're on.

1. **The login screen.** Switch your old one back on: `sddm`, `gdm`,
   `lightdm` or `ly`, whichever you had. Atmos switched it off but didn't
   remove it. If you had none, leave the second line out, and the computer
   starts at a text console. If you used greetd before Atmos, leave both out.

   ```sh
   sudo systemctl disable greetd
   sudo systemctl enable sddm
   ```

2. **What Atmos replaced.** Each file was kept beside the new one, as
   `<file>.atmos-backup`. If this lists any, put them back
   (`sudo mv <file>.atmos-backup <file>`):

   ```sh
   sudo find /etc -name '*.atmos-backup'
   ```

3. **Atmos.** `-Rns` also removes what came only with it. It lists everything
   first; use `-R` instead to keep the rest.

   ```sh
   sudo rm -f /etc/mkinitcpio.conf.d/atmos-splash.conf /etc/modprobe.d/atmos-nvidia.conf
   sudo pacman -Rns atmos-desktop
   sudo mkinitcpio -P
   ```

4. Take `splash` off the kernel's command line if you added it for Atmos, then
   restart.

Your settings and extensions stay until you delete them: `~/.config/atmos`,
`~/.local/share/atmos`, `~/.local/state/atmos` and `~/.cache/atmos`.

## Updates

Atmos updates itself: when a newer Atmos is out, it downloads it in the
background, checks it against the release's signed index, and puts it in
place when you quit Atmos (or at once, from "Restart to update" at the foot
of Settings' pages). Your settings and extensions stay, in `~/.config/atmos`.
"Update Atmos automatically" there turns it off; Atmos then only says a new
version is available. The session's own files (`atmos-desktop`: the
login session, the compositor and its config, the helpers) change less often; when a
release says they did, run the installer again.

The installer updates Arch with it. Arch can also be updated by itself:
Settings → System → Updates, or `sudo pacman -Syu`.

Atmos's compositor is built against a few of Arch's libraries. When Arch moves
one of them on, `pacman -Syu` refuses the whole update ("breaks dependency …
required by atmos-desktop") rather than leave you without a desktop. Run
Atmos's installer again once there is an Atmos built for the new library: it
updates both in one step. Until then Arch's updates wait, so keep that in mind
if you need one the day it comes out.
