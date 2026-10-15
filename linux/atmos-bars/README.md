# atmos-bars

Atmos's own title bar on every app's window, in the Atmos session: a
Hyprland plugin of Atmos's own (C++, from hyprbars' way of drawing a
decoration), built on your PC against the Hyprland installed there.

Apps that let the desktop draw their title bar (Qt and KDE apps,
terminals, mpv, most X11 apps, Wine) had none in the Atmos session:
Hyprland draws none of its own. With this they get the bar Atmos's own
windows have (`core/css/panel.css`, `core/panel.html`), the same in every
measure:

| | |
|---|---|
| The bar | 38 points; the theme's surface at the interface's opacity with 1.5 % of the ink over it, Hyprland's blur behind it (Atmos's one Blur); solid with Glass Windows off, black with AMOLED; a faint line (the ink at .07) below |
| Its left | The app's icon, 16 points, 12 in (found as the taskbar finds it: `src/apps.cpp` follows `desktop-entries.cjs`), then its title 9 further: Atmos's font, .76 rem, weight 500, the ink at .8, cut with an ellipsis |
| Its right | Minimise, maximise, close: 46 points wide, the full height, their 10-point glyphs (the same lines as `panel.html`'s SVGs) in the ink at .75; under the pointer the ink at .1 behind, close red (`#c42b1c`) with a white glyph |
| The window | Round corners (10, as Atmos's own; square while maximised or snapped), and Atmos's edge, a line of the ink at .1 just inside it all round (none while maximised) |

And it does what Atmos's own does:

- **A drag** moves the window, and snaps it at the screen's edges
  (`hyprland.lua` `atmosSnap` sees it as any other drag); dragged off a
  half or maximised, it gets its size back.
- **A double-click** maximises it, Atmos's way (the work area, the bar
  inside it: `atmosMax`), or puts it back.
- **The buttons**: minimise (to Atmos's special workspace, as the taskbar
  does), maximise or back (Ctrl+click: full screen), close (the app may
  ask first). Each goes through `hyprland.lua` (`atmosBars.act`).
- **The pointer resting on maximise** shows the snap layouts below it, as
  on Atmos's own windows: the plugin tells Atmos on its control channel
  (`snap-layouts 0x… x y`, `snap-layouts-leave 0x…`; `session-control.cjs`).
- **The top edge** (5 points) resizes the window, its ends the corners,
  except while maximised.

Not on: Atmos's own windows (class `atmos`: they draw theirs); an app
that draws its own (`src/look.hpp` `waylandWantsBar`, `motifWantsTitle`:
on Wayland one that asked xdg-decoration or KDE's protocol for client-side
decorations, or used neither, as GTK 4 and libadwaita apps, Chrome's and
Firefox's tabs; on X11 one whose Motif hints say no title, as Spotify's
and frameless Electron windows); a window full screen; Steam and its
games (`hyprland.lua`'s rule, `atmos_bars:no_bar`).

## Built, loaded, built again

- The atmos-desktop package (`linux/PKGBUILD`) carries this source to
  `/usr/share/atmos/atmos-bars`, and builds it as it installs or upgrades
  (`atmos-desktop.install`: `build.sh --if-needed`, about a minute, only
  when the source or Hyprland changed since; `atmos-bars.source` keeps the
  source's checksum) into `/var/lib/atmos/atmos-bars.so` with
  `atmos-bars.version` (the Hyprland it was built for). Its pacman hook,
  `/usr/share/libalpm/hooks/atmos-bars.hook` (`linux/atmos-bars.hook`),
  builds it again after each Hyprland update. The plugin isn't the
  package's own file: it's made for the Hyprland on each PC. It needs
  `gcc` and `pkgconf` (the package depends on them); Hyprland's headers
  come with Arch's `hyprland`.
- `hyprland.lua` loads it at login (`atmosBars.load`) only when
  `atmos-bars.version` is the Hyprland running: after an update the new
  Hyprland runs from your next login, with the plugin built for it; a
  plugin built for another is never loaded. The plugin also refuses itself
  if its headers aren't the running Hyprland's (Hyprland's own check).
- The new file replaces the old by a rename, never written over: the
  Hyprland you're logged in to keeps the one it loaded until you log out.
- **Off**: `ATMOS_BARS=0` (in `/etc/environment`, say) and log in again;
  or remove `/var/lib/atmos/atmos-bars.version`. Apps then have no
  bar, as before.

## What it hears and says

`hl.plugin.atmos_bars`, for Atmos and `hyprland.lua`:

| | |
|---|---|
| `style{ ink, surface, opacity, solid, black, font }` | Atmos's look, as it changes (`hypr.cjs` `barStyle`, told by `main.js` `_tellBars`): colours as integers, the opacity 0–1, the font's families |
| `state(address, "window" \| "snapped" \| "maximised")` | A window's state (`hyprland.lua` `atmosMax.squareCorners`): its edge round, square or none, and whether the top edge resizes |
| `height(address)` | The bar's height on a window (38), or 0: `hyprland.lua` places windows with it (maximised and snapped with the bar inside the work area) |

It runs `atmosBars.act(address, action)` and `atmosBars.shown(address)` in
`hyprland.lua` (as `hyprctl eval` does, on the next turn of Hyprland's
loop): only an address it writes itself and fixed words go in.

Hyprland keeps what an app asked through xdg-decoration and KDE's protocol
private: `src/main.cpp` reads it through the language's rule that explicit
instantiations aren't access-checked, against the exact headers it's built
with. X11 apps' Motif hints come over a connection of its own to XWayland,
made on a thread of its own and read without waiting: nothing in the
plugin waits on XWayland.

## Files

| | |
|---|---|
| `src/look.hpp` | Atmos's title bar in points, where a point on it is, its colour, which windows draw their own, what's said to Lua and Atmos. Pure |
| `src/apps.hpp`, `src/apps.cpp` | A window's app's icon, as the taskbar finds it. Pure |
| `src/bar.hpp`, `src/bar.cpp` | The bar (drawn under the window, above it: glass, then cairo's icon, title and buttons) and its pointer; the edge (over the window) |
| `src/main.cpp` | Which windows get one, `hl.plugin.atmos_bars`, Hyprland's private state, the X11 connection, Lua and Atmos told |
| `build.sh` | Builds against the installed Hyprland, installs by renaming |
| `tests/` | `make test`: the pure parts, with plain g++ (dev-install.sh runs them) |

Checked here: `make test` (18 tests), and the plugin compiled and linked
against Hyprland 0.56.2's headers (the libraries' at the tags of its
release) with GCC 14; `linux/hyprland.test.cjs` drives the Lua side with a
stand-in plugin. It needs a GPU to run, so it isn't run by the tests.
