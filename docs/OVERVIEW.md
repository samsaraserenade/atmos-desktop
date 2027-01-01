# Architecture

Atmos is built in layers, from the bottom up:

## Arch Linux

The system underneath: the kernel, drivers, sound, networking and packages.
Atmos installs as an Arch package and leaves those to Arch.

## Compositor

Draws and moves your windows. It's a fork of Hyprland 0.57.2, cut down to
what Atmos uses: every window floats. The title bars, their glass, the edge
light and the canvas with its zoom are Atmos's own code. `linux/hyprland.lua`
is its config. See [compositor/README.md](../compositor/README.md).

## Core

The desktop itself: the taskbar, launcher, Alt+Tab, Settings, wallpaper,
Files and the Terminal. It also looks after
panels, themes and permissions, runs the plugins, and decides what web
pages inside them (`atmos.web`) may do.

## Plugins

Clock, Now Playing and Device Monitor come with Atmos, and you install the rest. They
can have a window, work in the background, or both, like Weather and Music.
Some do something for other plugins, so each one doesn't build its own: your
location, say (only for plugins you let read it). Those install with whatever
uses them.

Plugins run in sandboxed frames and talk to Core through the Atmos SDK.
A few also run code outside the sandbox, with full access to your computer.
Settings says so before you approve them.
