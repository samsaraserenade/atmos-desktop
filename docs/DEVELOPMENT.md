# Developing Atmos

Requirements:

- Linux (Arch for the session and its package)
- Node.js and npm
- `cmake` and `ninja`, with `base-devel`, to build the compositor

Install dependencies and run Atmos:

```bash
npm install
npm start
```

`npm start` runs Atmos from this folder, on the same profile as an
installed Atmos (`~/.config/atmos`, and what's installed there);
`--extensions-root=<folder>` also loads the extensions in its `plugins/`
and `services/`. On another desktop it fills the screen and draws its own
taskbar: enough to try a change to a page, not the desktop. Atmos runs one copy at a time, so in your Atmos session try a
change with `linux/dev-install.sh` instead, which builds what changed and
installs it (see `linux/README.md`).

Build the AppImage (`dist/Atmos-<version>.AppImage`):

```bash
npm run build:linux
```

It carries Core: the shell, Files, the Terminal and the Wallpaper service.
Clock, Now Playing and Device Monitor come with it (`core/built-in-extensions.json`); any
other is installed from Settings → Extensions like any other.

Build the compositor (into `compositor/build/prefix`; see
`compositor/README.md`):

```bash
compositor/build.sh
```

`linux/` makes it the whole desktop on Arch with Atmos's compositor: the login
session, the compositor's config, the `atmos-desktop` package
(`linux/PKGBUILD`), `atmos-setup`, and `install.sh` and `dev-install.sh`
to install it from a clone and try your changes in your own session (see
`linux/README.md`).

## Build an extension

In a clone of this repository:

```bash
npm install
npm run new:extension -- ../my-app
```

That makes an extension from the template: a panel, tests
against a fake Atmos, and typings for your editor. Start Atmos with
`--dev-extension=<folder>`, or use Settings → Extensions → Sources →
Develop from a folder, to run it from where you write it: it reloads as
you save, with no approval prompts (with Atmos already open, it asks once
to load it for that session). As root, add `--no-sandbox`; Atmos then
opens no web pages. To share it, `npm run pack` in its folder makes the
files to attach to a GitHub release of your repository, which anyone
can then add in Settings → Extensions → Sources. The guide is
[ATMOS_CORE_INTEGRATION.md](../ATMOS_CORE_INTEGRATION.md): § 1 to get going,
§ 4 the Atmos SDK, § 7 security and publishing.

## Signing Atmos's own packages

`core/trusted-keys.json` holds Atmos's keys. They sign the index that says a
new Atmos is available, and only they may say `"publisher": "atmos"`.

```bash
npm run keys:create -- <file outside the repo>   # a new key, encrypted; added to core/trusted-keys.json
npm run keys:show -- <file>                      # its id, and whether Atmos trusts it
npm run pack:extensions -- --key <file>          # the released extensions and a signed index.json → dist/packages
```

It stops if an extension has uncommitted changes, or changed without a higher
version. To replace a key, add the new one, mark the old one `"revoked"` and
ship an Atmos update. Keep a backup of the key file.

## Repository layout

```text
Atmos/
├── core/        # The runtime: the shell, windows, Settings, Files, the Terminal, the
│                #   extension host and SDK, web pages for extensions; built-in parts in
│                #   core/system (Files, the Terminal, the wallpaper)
├── compositor/  # Atmos's compositor: Hyprland forked at 0.57.2, with its libraries
├── linux/       # The session on Arch: the package, atmos-setup, the compositor's config
├── scripts/     # Tests, permission audit, build hook, end-to-end checks
├── templates/   # The extension template (npm run new:extension)
├── docs/        # Install details, architecture, security model, Files
├── install.sh   # The installer (the README's Install)
├── .github/     # CI (npm run test:all on every push), how to contribute, reporting a security hole
├── release.json # What is released
└── ATMOS_CORE_INTEGRATION.md   # The extension API
```

## Tests

| Command | What it does |
|---|---|
| `npm run test:all` | Every test below except the end-to-end checks |
| `npm run test:core` | Core tests |
| `npm run test:permissions` | Checks each bundled extension's code (here, the Wallpaper service) against its declared permissions |
| `npm run test:build` | The build and release scripts (`scripts/build/after-pack.cjs`, packing, the release guard) |
| `npm run test:sdk` | The extension template: it is made, its own tests pass, and the typings cover the SDK |
| `npm run test:linux` | The session's own files: the compositor's config, the session scripts, the installer and the package |
| `npm run test:compositor` | The window bars' unit tests (C++, with `make` and `g++`) |
| `node scripts/e2e/<name>.cjs` | End-to-end checks in a throwaway profile (see `scripts/e2e/README.md`) |
