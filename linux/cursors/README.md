# BreezeX-Dark, Atmos's cursor

The package installs it to `/usr/share/icons/BreezeX-Dark`, and `hyprland.lua` uses it when Settings → Appearance →
Cursor has saved none ("default" there is XCursor's own). Chosen 2 Dec 2026 as the default.

- From: [BreezeX_Cursor](https://github.com/ful1e5/BreezeX_Cursor) by Abdulkaiz Khatri (ful1e5), release v2.0.1,
  its `BreezeX-Dark.tar.xz` as published (sha256
  `8cdf743466b0f1565fe5f290dd48ef4c02d91778458d0d3cc56437515255b653`).
- Changed on 26 Dec 2026, by `shrink.py` here: only the sizes Atmos offers (24, 32, 40, 48, at every scale), without
  the empty border around each picture, and the two loading cursors at 50 pictures a second rather than 100. The
  pictures themselves are as they were. 27 MB installed became 6.5.
- Licence: GPL-3.0, the same as Atmos's own (`../../LICENSE`). Its source (the SVGs and build) is at the address above; the change's is `shrink.py`.
