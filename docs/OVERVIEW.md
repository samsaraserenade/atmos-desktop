# Architecture

Atmos is built in layers: its compositor at the bottom, Core on it, and
extensions (plugins and services) on top.

## Compositor

Atmos's own compositor (`compositor/`): Hyprland forked at 0.57.2, with
the libraries it was released with, cut to what Atmos uses (every window
floats). Atmos's window bars are its own code: the title bars, their glass,
the edge light, and the canvas with its zoom. `linux/hyprland.lua` is its
config. See [compositor/README.md](../compositor/README.md).

## Core

The runtime that powers Atmos. It runs the shell (the taskbar, the
launcher, Alt+Tab, Settings), manages windows, panels, appearance,
permissions and the extension lifecycle, Files and the Terminal, and it
hosts the web pages an extension shows (`atmos.web`) and decides what they
may do.

## Plugins

User experiences built on top of Atmos. Plugins can provide interfaces,
background processes and custom functionality. Atmos's own apps
(Weather and Music, say) are plugins too,
released apart from the shell.

## Services

Reusable capabilities shared between extensions, so each one doesn't
reimplement them. Wallpaper is part of Core itself; the others are
extensions like any plugin, released on their own and installed with what
uses them: Location (yours, set once, for the extensions you let read
it), full-screen viewing, charting, currency conversion and live market
data.

Every plugin's interface runs in sandboxed frames and talks to Core through the
Atmos SDK. A service is a library that runs inside the frames of the extensions
that use it. A few plugins and services also have main-process code: those have
full access to your computer, and Settings says so before you approve them.
