# Installing Atmos

The short version is in the [README](../README.md#install). This page has the
details.

## Don't have Arch yet?

Atmos needs Arch Linux first. It takes about fifteen minutes:

1. Download the [Arch ISO](https://archlinux.org/download/) and write it to a
   USB stick, with Rufus or balenaEtcher on Windows, or GNOME Disks on Linux.
2. Start the computer from the stick. On Wi-Fi, connect with
   `iwctl station wlan0 connect <your network>`.
3. Run `archinstall`, set these and leave the rest:

   | In archinstall | Choose |
   |---|---|
   | Disk configuration | The disk for Arch. **This erases it**, so copy off anything you want to keep. |
   | Profile | Minimal |
   | Graphics driver | NVIDIA's open driver for a GTX 16, RTX 20 or newer. An older NVIDIA card needs another driver: see [Arch's NVIDIA page](https://wiki.archlinux.org/title/NVIDIA). Otherwise what it offers |
   | Network configuration | NetworkManager |
   | User account | Yourself, as a superuser (sudo) |
   | Locales, Timezone | Your keyboard layout, language and time zone, which Atmos uses too |

4. Restart without the stick and sign in. On Wi-Fi, `nmtui` connects. Then run
   Atmos's installer (step 2 in the [README](../README.md#install)).

## What the installer does

Nothing changes until you press Enter at **Ready**.

| Stage | What happens |
|---|---|
| **Check** | Looks at your computer: Arch, your account, network, disk space, graphics, sound and login screen. If something is in the way, it stops and says what to do. |
| **Choose** | Asks which web browser you want: Firefox, Chromium or none. Atmos doesn't come with one. |
| **Ready** | Says what it will do. `d` shows every command, Enter installs and `q` leaves. |
| **Install** | Downloads Atmos and checks its signature, updates Arch and installs Atmos in one go, then sets up the login screen, keyring, NVIDIA and boot splash. |
| **Done** | Shows a few keys to know. Enter restarts. |

It never touches your disks, partitions, bootloader or files. A system file it
replaces is kept beside it as `<file>.atmos-backup`, and one you changed since
as `<file>.atmos-edited`. The log is `~/.local/state/atmos/install.log`.

Run it again any time to update or repair. It also takes:

| Option | What it does |
|---|---|
| `--dry-run` | Checks, asks and shows the plan, then stops |
| `--demo` | Plays the whole thing on a made-up computer |
| `--yes` | Asks nothing |
| `--browser <name>` | `firefox`, `chromium` or `none` |
| `--login-screen` | Starts at the login screen instead of Atmos's lock screen |
| `--help` | Lists the rest |

Atmos also limits system logs to 500 MB and crash dumps to 256 MB each, 2 GB in
all. Your own settings in `/etc/systemd/` win.

## Updates

**Atmos** tells you in Settings when there's a new version. Press Update, or
run the installer again: it checks the signature, and asks for your password.
If your login screen isn't Atmos's (you installed the package by itself, or
went back to your own), an update leaves it alone. `atmos-setup` makes Atmos
what the computer starts with.

**Arch** updates with the installer, in Settings → System → Updates, or with
`sudo pacman -Syu`. Sometimes pacman refuses with "breaks dependency … required
by atmos-desktop". Arch has moved on a library the compositor needs, and
refusing keeps your desktop working. Arch's updates wait until there's an Atmos
built for it, then the installer updates both.

## Removing Atmos

```sh
atmos-remove
```

It lists what will go and asks first (`--dry-run` only lists). Your old login
screen and system files come back, and the packages that came only for Atmos go.
NVIDIA's stay, as your screen needs them. Restart to finish. If you had no other
login screen, the computer starts at a text console.

Your files stay, and so do Atmos's settings and extensions. To delete those too,
remove `~/.config/atmos`, `~/.local/share/atmos`, `~/.local/state/atmos` and
`~/.cache/atmos`.

## If something goes wrong

Ctrl+Alt+F2 is always a text console. Fixes are in
[linux/README.md](../linux/README.md#when-something-goes-wrong).

## By hand

For a first install without the installer. The two checks should say `Signature
Verified Successfully` and `OK`. If either fails, nothing is installed.

```sh
sudo pacman -Syu
curl -fL --remote-name-all https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/{atmos-desktop-x86_64.pkg.tar.zst,SHA256SUMS,SHA256SUMS.sig}
printf -- '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAg4LLhaVwNQP+D52BhDLp2d7FYoAZWq1edC2rmeKqxeE=\n-----END PUBLIC KEY-----\n' > atmos.pem
openssl pkeyutl -verify -pubin -inkey atmos.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig &&
  sha256sum -c --ignore-missing SHA256SUMS &&
  sudo pacman -U ./atmos-desktop-x86_64.pkg.tar.zst
atmos-setup          # atmos-setup --dry-run says what it will do first
```

For the boot splash, add `splash` to the kernel's command line. With GRUB, that's
`GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then
`sudo grub-mkconfig -o /boot/grub/grub.cfg`. `GRUB_TIMEOUT_STYLE=hidden` and
`GRUB_TIMEOUT=1` there hide GRUB's menu too.

From a clone of this repository, `npm ci && npm run build:linux`, then
`linux/install.sh`, does the same. Atmos isn't in the AUR yet, as it isn't taking new accounts.
