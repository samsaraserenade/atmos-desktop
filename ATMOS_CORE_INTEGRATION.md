# Atmos extension guide

How to build extensions for Atmos, and how Atmos runs them.

Atmos is a desktop for Linux. It comes as the shell (the taskbar, the
launcher, Settings, Files and the Terminal); everything beside it comes from
extensions: apps in windows of their own, background work and shared services. Atmos's own apps (Atmos
Browser, Music, Matrix Chat, Finance) are extensions too, released on their
own.

An extension is a folder with an `extension.json` and some JavaScript. Each
panel or background task it has runs in a sandboxed frame,
and talks to Atmos only through the **Atmos SDK** (`import atmos from
'atmos-sdk'`). Atmos owns the workspace around it: layouts,
Settings, the theme, permissions and routing between extensions.

| Section | | Who needs it |
|---|---|---|
| 1 | [Start here](#1-start-here): make, run, test and share an extension | everyone |
| 2 | [How an extension works](#2-how-an-extension-works): files, surfaces, what Atmos owns | everyone |
| 3 | [The manifest](#3-the-manifest) (`extension.json`) | everyone |
| 4 | [The Atmos SDK](#4-the-atmos-sdk) | everyone |
| 5 | [Services and libraries](#5-services-and-libraries) | when you share code or data between extensions |
| 6 | [Main-process code](#6-main-process-code-maincjs) (`main.cjs`) | extensions with full access only |
| 7 | [Permissions and security](#7-permissions-and-security) | everyone; the second half is Atmos's own machinery |
| 8 | [Tools: typings, tests, licensing](#8-tools-typings-tests-licensing) | everyone |
| 9 | [Checklist](#9-checklist) | before you share one |
| 10 | [Compatibility](#10-compatibility) | when upgrading an older extension |

Parts marked **Extensions with full access only** describe what Atmos gives
extensions outside the sandbox (section 7, "Full access"). A sandboxed extension
is refused them, so you can skip them if yours is sandboxed.

## 1. Start here

### Make one from the template

The Atmos repository has a template: a panel with a counter, with tests. In a clone of
[atmos-desktop](https://github.com/samsaraserenade/atmos-desktop):

```sh
npm install
npm run new:extension -- ../weather --name "Weather" --publisher you
```

The folder's name (`weather`) is the extension's **id**: lowercase letters,
numbers and hyphens. You get:

| File | |
|---|---|
| `extension.json` | The manifest: its name, the Atmos it needs, its surfaces and its permissions (section 3) |
| `panel.js` | A panel, its own frame |
| `src/` | Code it uses, kept apart from the page so it can be tested in Node |
| `styles.css`, `icon.svg` | Styles (Atmos's theme arrives as CSS variables) and an icon drawn in the text colour |
| `tests/` | Tests against a fake Atmos: `npm test` |
| `.atmos-sdk/` | Copied from Atmos: the SDK's typings, the manifest's schema and the test kit (section 8). Never served to a frame |

### Run it while you write it

Start Atmos with the folder as a **developer extension**:

```sh
# Atmos installed
~/.local/share/atmos/Atmos.AppImage --dev-extension="/path/to/weather"

# Atmos from source (in the repository)
npm start -- --dev-extension="/path/to/weather"
```

With Atmos already open (in the Atmos session it always is), the
same command hands the folder to it: Atmos asks you to load it, for this
session, saying what it asks for and where it is. One question at a time:
a folder handed over while Atmos is asking about another is dropped (said
in its log); run the command again once you've answered. Settings →
Extensions → Sources → **Develop from a folder** does
the same from Atmos itself. A folder never stands in for an installed copy
of its id: remove that one first.

- It loads straight from that folder, without asking for approval, as a
  sandboxed extension with a **Developer** badge in Settings → Extensions.
- Its frames reload whenever you save a file. A changed `extension.json` is
  read again first (new permissions and hosts apply at once). A surface
  added or removed needs a restart, and Settings says so.
- Atmos runs one copy at a time: a second start hands its folders to the
  first (above) and brings it to the front; its other flags are ignored.
- Add `--devtools` to open the developer tools (F12) and see your frames'
  consoles.
- As root, add `--no-sandbox` (Atmos then opens no web pages: without the
  sandbox they aren't safe).
  `--remote-debugging-port=9222` lets Playwright or Chrome's DevTools
  attach, for tests that drive the real Atmos.
- For a service, use `--dev-service=<folder>`. Either flag can be given more
  than once.
- If you've also installed an extension with the same id, Atmos loads the
  installed copy and ignores the folder, since the folder would otherwise
  use that copy's data. Settings says so on its card; remove the installed
  copy, or rename your folder.

A developer folder has exactly the limits of any sandboxed extension: it
can't have a `main.cjs`, and reaches only what it declares.

### Test it

```sh
cd weather
npm test
```

The tests run in Node against a fake Atmos that has the SDK's shape and
refuses what a real one would (an undeclared host, say). Section 8 has the
details.

### Share it

**From your GitHub repository** (Atmos 0.19.3): raise `"version"`, run
`npm run pack` (`node .atmos-sdk/pack.cjs`), and attach the two files it
writes to `dist/` (`<id>-<version>.atmos` and `index.json`) to a GitHub
release. Atmos reads the latest release. People add your repository on the
Extensions page (sources → Add a source → `github.com/you/repo`), install
it from Available and, after a restart, approve what it asks for; every
new version asks them again. Section 7, "Publishing from GitHub", has the
details, and signing.

**By hand:** copy the folder (you can leave out `node_modules`, `tests` and
`.atmos-sdk`) into `~/.config/atmos/plugins/` on the other computer, or
`services/` for a service, and restart Atmos. Nothing of it shows yet: a
dot on the Atmos button, at the left of the taskbar, turns the negative
colour ("Extensions: Weather needs your approval" on hover), and
Settings → Extensions lists it under **Waiting for your approval** with a
Review button that takes you to its card further down. The card lists its
permissions and what it shares; **Approve** loads it at once, with no second
restart. Any later change to its files asks for approval again (section 7).

### The smallest extension by hand

Two files are enough. `extension.json`:

```json
{
  "apiVersion": 4,
  "engines": { "atmos": ">=0.15.0" },
  "version": "0.1.0",
  "displayName": "Hello",
  "permissions": {}
}
```

and `panel.js`:

```js
import atmos from 'atmos-sdk';

const saved = await atmos.state.get();
const visits = (saved.visits ?? 0) + 1;
await atmos.state.update({ visits });
document.body.textContent = `Hello from ${atmos.extension.id}: visit ${visits}`;
```

## 2. How an extension works

### Plugins, services and libraries

- A **plugin** is what people use: panels, a settings
  page and background work.
- A **service** supplies behaviour or data to other extensions: methods its
  background frame exposes, or (with full access) main-process handlers.
- A **library** is a service marked `"library": true`: modules other
  extensions import into their own frames, with no lifecycle, interface or
  state of its own.

Section 5 says when to use which.

### Files and surfaces

```text
weather/
├── extension.json       # the manifest (section 3)
├── panel.js             # a panel
├── settings.js          # a settings page (a window of its own)
├── boot.js              # a background frame for the whole session
├── effect.js            # an effect over your windows (SDK 1.12, with "overlay")
├── main.cjs             # extensions with full access only: main-process code (section 6)
├── src/
└── assets/
```

Atmos makes a frame for each entry file:

| File | Surface | The frame |
|---|---|---|
| `panel.js` | panel | fills the panel while it is shown |
| `settings.js` | settings page | the extension's settings, in a window for them alone ("<name> settings"), opened from its card's Settings on Settings → Extensions, where Atmos as one window shows them, under the card (since 28 Oct 2026: never among Atmos's own settings). Atmos Browser draws its own on its new tab (since Atmos Browser 1.4.0) |
| `boot.js` | background | hidden, running for the whole session |
| `effect.js` | effect (SDK 1.12) | the size of the screen, over your windows: see below |

**How tall a frame is.** A panel's frame fills the panel. A settings
page's frame is as tall as the content of its
`<body>`: the SDK measures `<body>` and Atmos sizes the frame to match, as
the content changes. Atmos sets `html` and `body` to `height: auto` in those
frames (a `height: 100%` reset would make the frame as tall as itself, and
a settings page 0 px), and content that is `position: absolute` or `fixed`,
or floated, doesn't count. A frame that measures 0 px with something in it
says so in its console.

A frame lives exactly as long as its surface: switching panels or changing the layout removes it, and showing it again makes a new
one. Only the background frame lasts all session (see section 4, "Keeping
work alive").

**Labels, icons and options** come from `"contributes"` in `extension.json`.
Without it, the files above are used with `displayName`. With it, only the
surfaces it lists are created, so list each one (`"boot": {}` is enough for
`boot.js`):

```json
{
  "contributes": {
    "panel":    { "label": "Weather", "icon": "icon.svg", "glass": true },
    "settings": { "label": "Weather" },
    "boot":     { "entry": "boot.js" }
  }
}
```

Every entry takes `label`, `icon` (a file in the extension) and `entry` (a
file other than the conventional one). The other options:

| Option | On | What it does |
|---|---|---|
| `"order": 10` | panel | Where it goes among the others (lower first) |
| `"default": true` | panel | Asks to be the panel Atmos opens on. One Atmos ships with comes first (`core/built-in-extensions.json`: Atmos Browser from 0.18, none since the shell is released alone); otherwise the first extension to ask gets it, and any other is passed over with a line in the log |
| `"glass": true` | panel | Atmos draws its frosted glass under the frame where the frame asks (`atmos.surface.trackGlass`, section 4), following the panel's blur and opacity. A frame's own `backdrop-filter` can't blur the wallpaper behind it |
| `"legacyId"`, boot `"keys"` | | Extensions with full access only (section 4) |

**An effect** (SDK 1.12, Atmos's Linux session) is a frame over the work
area (the screen above the taskbar), drawn over
your windows: rain, snow, anything a canvas draws. It sits in Atmos's
effects window, above every app and under the taskbar, the
launcher and Atmos's popups, and it never takes a click, a scroll or a
key: they reach the windows under it. It's in screenshots, as anything on
the screen is. It's shown only with
`"permissions": { "overlay": true }`, which the person approves ("Draw
effects over your windows…"), sandboxed extensions included; without it,
`effect.js` or `"effect"` is passed over. One effect per extension
(`"effect": { "label": "Rain" }`, or `effect.js` by convention).

Its page is see-through: draw only what it shows. It hears where the apps'
windows are with `atmos.surface.onWindows(fn)` (section 4): rectangles on
the shown workspace, bottom to top, title bars included, each with an id of
the effects' own so you can follow a window as it moves, never whose they
are (up to 20 times a second while one moves). It can't open menus, write the clipboard or open a save dialog
(nobody clicks it); talk to it from your panel through
`atmos.state` or `atmos.events`. While `shown` is false (a fullscreen game
or video, the screen locked) it isn't seen: stop drawing. Keep it light:
Hyprland redraws what it covers every frame it changes. WebGL on an
`OffscreenCanvas` in a worker keeps the work off Atmos's own thread and
the CPU (Weather does).

What sits on the windows (snow settled on them) is better drawn by Atmos
with each window: `atmos.surface.setWindowArt(art)` (section 4) puts pixel
art on a window's top, and Atmos's compositor draws it with the window,
so it moves with it exactly and whatever covers the window covers it too.
A drawing of your own there is a moment late as a window moves (where the
windows are is told a few times a second). It resolves whether Atmos draws
it: false (Atmos on sway, or not the Atmos session) and you draw it
yourself, as before.

`"commands"` beside the surfaces (SDK 1.3, Atmos 0.20) declares rev/
commands for Atmos's launcher (section 4, "Commands in Atmos's bar").

Panels have no keys of their own from Atmos 0.19.1: `"shortcut"` and
`"shortcutToggles"` are still accepted, so a manifest that has them stays
valid, and ignored.

Labels are plain text and icons are drawn as a mask in the current text
colour, so single-colour SVGs work best. Nothing an extension declares is
ever put into Atmos as markup.

### What a frame loads

Every file a frame loads is an ES module (or stylesheet, image, font…)
served from the extension's own origin (`atmos-ext://…`), so relative
imports, `new URL('./x.css', import.meta.url)`, fonts and images work as on
the web.

- **Scripts** load only from the extension's own files and from the library
  services it declares in `invokes`.
- **Stylesheets and fonts** load only from its own files (fonts also as
  `data:` URLs).
- **The network** (`fetch()`, WebSockets, images, media) reaches only the
  hosts in `permissions.network`. For APIs that send no CORS headers, use
  `atmos.fetch()` (section 4).
- **WebAssembly** needs `"wasm"` in `permissions.browser`.
- **WebRTC** needs `"webrtc"` in `permissions.browser`. No policy covers it
  (a peer connection's STUN and TURN servers can be any host), so without
  it Atmos takes `RTCPeerConnection`, `RTCDataChannel` and the rest out of
  its frames before its code runs: Atmos's script comes first in every HTML
  document it serves for the extension, its own pages too, and its SVG
  documents run no script.
- **Never served:** folders named `data`, `tests`, `backups` and
  `_to_delete`, anything whose name starts with `.`, and any link that
  points outside the extension's folder.

### What Atmos owns

Atmos owns the shell around every surface; the extension owns what's in its
frame.

- **Panels.** Atmos supplies the layouts (single, columns, rows, stacks, a
  grid of four, and four floating windows the user moves and resizes),
  switching and saved placement. The frame fills its section at its real size;
  `atmos.surface.presentation` says whether that is `'full'`, `'tile'` or
  `'window'`. Atmos draws no header, toolbar or visual identity for a
  panel, so design it from the extension's own purpose, and don't copy
  another extension's interactions. (In a window of its own, or a floating
  window in the desktop's layout, Atmos's title bar shows the panel's name
  and icon.)
- **Settings.** Settings → Extensions lists every extension, where it is
  switched on or off (at the next start), approved, and its permissions and
  dependencies shown, and installs, updates and removes packages. An extension's own
  preferences belong in its own surfaces, or its settings page.
- **Theme.** Frames get Atmos's CSS variables (`--ink-rgb`,
  `--surface-rgb`, `--app-font-family`, and the semantic colours
  `--color-positive`, `--color-negative`, `--color-neutral`…) and any font
  imported in Appearance, and follow changes (in an app's own window too).
  A panel frame also gets its panel's glass: `--panel-opacity` and
  `--panel-blur`, and `--panel-backdrop` (unset in the desktop window). In
  a window of its own, the window paints that glass once, so Atmos sets
  them to `0`, `0px` and `none`: paint panel material as
  `background: rgba(var(--surface-rgb), var(--panel-opacity, …))` and
  `backdrop-filter: var(--panel-backdrop, blur(var(--panel-blur, …)) …)`
  and it's right in both (a backdrop filter in a frame repaints the window's
  glass under it: a second layer).
- **Keys.** Keys pressed inside a frame that aren't typing reach Atmos's
  own shortcuts, so they work whichever panel has focus (section 4, "What a
  frame can't do").

### Where extensions come from

| Source | Where |
|---|---|
| Part of Atmos | `core/system/<id>`: the system service (Wallpaper) only. Location was one until 0.21; it's a service of its own now |
| Built in | what an installer carries (`core/built-in-extensions.json`: Atmos Browser from 0.18 until the shell was released alone, 28 Oct 2026; none now): official, never offered in the first-start picker, switched off rather than removed, and updated by a newer signed package like any other |
| Bundled | `plugins/` and `services/` in the folder `--extensions-root=` names, running from source (`npm start`; none without it: extensions have repositories of their own). An installer bundles only the built-in ones; the first start offers what the Atmos's own source releases, when it releases any (with none on offer it asks nothing) |
| Installed | `~/.config/atmos/{plugins,services}/<id>/`, by Settings → Extensions or by hand |
| Developer | a folder named with `--dev-extension` or `--dev-service` |

Where an extension sits, and who signed it, don't decide what it may do; what
it declares does. Each has an **access** (`core/js/sdk/extension-access.mjs`):

| Access | Which extensions |
|---|---|
| `system` | In `core/system`: part of Atmos. Always on. Nothing elsewhere can claim it |
| `full` | One with a `main.cjs`, a library, or one asking for `node`, `electron`, `ipc`, `provides` or `web`; and the service Core gives something by id (`location`). Not sandboxed, and its approval says so |
| `sandboxed` | Everything else. What a manifest says about its access is ignored |

When the same id is in several places, a system service always wins. Otherwise
the highest `version` wins (the bundled one on a tie), and the next one down is
kept as a fallback that loads if the winner can't (a damaged update, say;
Settings says so). One waiting for your approval waits, rather than hide behind
it. A developer folder never replaces an installed copy.
Ignored copies are logged.

Extensions are found when Atmos starts, so a new or removed one needs a
restart (a developer folder's changes don't). Installs from before the
`services` rename used a `service/` folder, which Atmos moves on first
launch.

## 3. The manifest

Every extension has an `extension.json`. A typical sandboxed one:

```json
{
  "$schema": "./.atmos-sdk/extension.schema.json",
  "apiVersion": 4,
  "engines": { "atmos": ">=0.15.0" },
  "version": "1.0.0",
  "publisher": "you",
  "displayName": "Weather",
  "description": "Today's weather.",
  "contributes": { "panel": { "label": "Weather", "icon": "icon.svg" } },
  "permissions": {
    "network": ["api.open-meteo.com"],
    "invokes": ["service:location"]
  },
  "dependencies": { "location": "^1.0.0" }
}
```

`"$schema"` lets an editor check the file and complete it (section 8).

| Key | Meaning | See |
|---|---|---|
| `apiVersion` | The extension API it's written for: `4` for SDK 1.x | below |
| `engines` | The Atmos versions it runs on: `{ "atmos": ">=0.15.0" }` | below |
| `version` | Its own version, `MAJOR.MINOR.PATCH`. Needed to be packaged, and for others to depend on it | below |
| `publisher` | Who publishes it. `"atmos"` for extensions with full access, and it must match the key that signs them | 7 |
| `displayName`, `description` | Its name in Settings (and default label), and one line about it | 2 |
| `banner`, `icon`, `screenshots`, `about`, `links` | Its store page in Settings → Extensions, all optional: a 3:1 banner (PNG, JPEG, WebP or GIF, 1 MB), an icon (also SVG, 256 KB; default its panel's), up to four screenshots (2 MB each), a longer text (paragraphs split by a blank line, 4,000 characters) and https links (`website`, `source`, `docs`, `support`, `x`, `discord`). Packers copy the pictures beside the package with their hashes in the index, so Settings shows them before it's installed | below |
| `contributes` | Its surfaces: labels, icons, entry files and options; its rev/ commands (1.3); its inputs and outputs (1.13, see "Inputs and outputs") | 2 |
| `permissions` | Everything it uses: network hosts, browser permissions, other extensions | 7 |
| `exports` | What it shares with other extensions, with whom, and (Atmos 0.16) what each gives | 7 |
| `dependencies` | Services (or plugins) it needs, with version ranges; also its start order | below |
| `library` | `true` on a service that is a library | 5 |
| `isolation` | `"origin"`: extensions with full access only (section 4, "Storage") | 4 |
| `legacyStorage` | Extensions with full access only: data kept elsewhere before (section 4) | 4 |
| `after`, `supersedesServices` | Start order only (prefer `dependencies`), and legacy services a plugin replaces | below |
| `auditExclude` | Folders the permission audit skips | 7 |
| `contract` | A service's own API description (formerly `service.json`). Atmos doesn't read it; the service's tests do | 5 |
| `requires` | Capabilities of older Atmos versions (section 10). Not needed with `engines` | 10 |
| `runtime` | `"frame"`, for Atmos 0.11 and older only (section 10) | 10 |
| `tier` | Ignored by Atmos (from before access came from what's declared). Say nothing of it | 2 |

Unknown keys are ignored, except in `permissions` and `exports`, where they
make the block invalid.

### Which Atmos it runs on

- **`engines.atmos`** is a version range, as in npm: `">=0.15.0"`, `"^1.0.0"`
  and so on. Short forms work: `">=0.15"`, `"^1"`, and `"0.15"` for any
  0.15.x. Atmos doesn't load an extension whose range leaves it out, and
  the extension manager doesn't offer it; Settings says "not for this
  Atmos" and what it needs.
- **`apiVersion: 4`** marks an SDK 1.x extension. Atmos 0.14 and older don't
  read `engines`, but they do refuse an `apiVersion` above their own, so
  this keeps them from loading it.
- **Something new in SDK 1.1** (marked "1.1" in section 4) needs
  `">=0.16.0"`: Atmos 0.15 reads `engines` and says the extension isn't for
  it, rather than running it without the call. SDK 1.2's `atmos.web`
  (full access) needs `">=0.17.0"`; SDK 1.3's `atmos.commands` and
  `"commands"`, `">=0.20.0"`.

### Versions and dependencies

```json
{
  "version": "1.0.0",
  "dependencies": {
    "charting": "^1.2.0",
    "currency": "^1.0.0",
    "market-data": { "version": "^0.4.0", "optional": true }
  }
}
```

- A bare id is a service; write `"plugin:<id>"` for a plugin.
- Ranges: `1.2.3` (exactly), `^1.2.3` (compatible: below `2.0.0`, or below
  `0.5.0` for `^0.4.x`), `~1.2.3` (patch updates), `>=1.2.3` and `*`.
- List every service and plugin in `permissions.invokes` as a dependency,
  so Atmos can say what's missing. The system service (`wallpaper`) is
  part of Atmos and always there, so an extension needn't list it. Location is a
  service, installed with what names them: list them (the example above
  does), or the user has to install them themselves. The
  bundled extensions list them anyway: `npm run test:permissions` checks
  that every invoke is a dependency, along with the ranges and that a
  released extension's required dependencies are released too.

At startup, an extension whose **required** dependency is missing,
switched off, can't load, or has a version outside the range doesn't load
either, and Settings says why ("Needs Charting, which is switched off"). The
dependency's own row lists what uses it.

An **optional** dependency never stops loading: the extension checks for it
and hides what needs it. A library that isn't loading this session can't be
imported (`atmos.library()` rejects), which is how a frame checks. Finance
does this before it mounts and,
without Market Data, hides its market charts.

The extension manager installs required dependencies with an extension,
and **offers** optional ones ("Optional: <name>" with its own Install
button) when a source has a version in range. One marked `"recommended":
true` is installed with the extension the first time, but stays optional:
it can be removed, switched off or fail without stopping the extension,
and an update doesn't bring it back. An update that recommends it for the
first time installs it too (Atmos 0.21), so its users get what a new
install gets; but once the user removed it, or cancelled its install, no
extension's recommendation brings it back:

```json
"market-data": { "version": "^0.4.0", "optional": true, "recommended": true }
```

### Start order

Extensions of the same kind start in alphabetical order, after their
dependencies of that kind; services always start before plugins. This
decides when each `main.cjs` activates and the order frames are made (and
so the default panel order).

The older `"after": ["market-data"]` still orders startup and nothing
else: only installed, enabled ids of the same kind count, missing ones are
ignored, and a cycle is logged and broken alphabetically. Bundled
extensions use `dependencies` instead (the tests refuse `after` in them).

An plugin replacing a legacy standalone service may declare
`"supersedesServices": ["old-service-id"]`, which stops that service's
`main.cjs` from starting while the plugin is installed. Atmos ignores it
from sandboxed plugins.

## 4. The Atmos SDK

### Using it

Entry files import `atmos-sdk` and render into their own `document`. Atmos
serves the SDK to every frame; the typings in `.atmos-sdk/` are only for
your editor.

```js
import atmos from 'atmos-sdk';

document.body.innerHTML = '<main class="weather"></main>';

const saved = await atmos.state.get();
await atmos.state.update({ city: saved.city ?? 'London' });
atmos.lifecycle.onCleanup(atmos.state.onChange(next => render(next)));   // other frames' changes

const response = await atmos.fetch('https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.1&current=temperature_2m',
  { signal: atmos.lifecycle.signal });
render(await response.json());

document.addEventListener('contextmenu', event => {
  event.preventDefault();
  atmos.contextMenu.open(event.clientX, event.clientY, [
    { id: 'refresh', label: 'Refresh', run: () => load() },
  ]);
});
```

Every call is asynchronous and checked by Atmos against the manifest. A
refused call rejects with an `AtmosPermissionError` naming what to declare.
Subscriptions (`events.on`, `listen`, the `onChange`s) don't reject: a
refusal is logged in the frame's console.

**What SDK 1.x promises.** `atmos.SDK_VERSION` is `'1.19.0'` (unreleased; `'1.12.2'` in Atmos 1.1),
and a later 1.x only adds (since 1.12, some things went before a release, used only by Atmos's own extensions: `atmos.surface.setBar`, `atmos.audio`, sidebar widgets and `atmos.surface.setMenu`; in 1.18, 1.4's `atmos.nowPlaying`; and in 1.19, drawer panels (`atmos.drawer`, `"drawer"`), 1.9's `atmos.files.onOpen` (with `"opens"` and `context.opened`) and resource providers (`context.registerResourceProvider`, `"resources"`, `atmos-resource://`)). What 1.1 added is marked **1.1**; 1.2 added
only `atmos.web`, for extensions with full access; 1.3, `atmos.commands` (with
`"commands"` in the manifest) and ui.css's bar; 1.4, `atmos.nowPlaying` (gone in 1.18); 1.5, `atmos.web.close(tabId, { sleep })` for extensions with full access, and Atmos's own keys taken before a frame's code sees them; 1.6, a command's `aliases`; 1.7 adds nothing and deprecates the wallpaper's `mode` and `opacity` (Atmos has no see-through window); 1.8, `atmos.shortcuts`; 1.9, `atmos.files.onOpen` (with `"opens"`, for extensions with full access; gone in 1.19); 1.10, `atmos.files.save` and `atmos.midi`; 1.11 adds nothing and writes the clipboard only just after a click or key in the frame, or a choice in its menu; 1.12, the `effect` surface (with `"overlay"`) and `atmos.surface.onWindows` (1.12.1 adds nothing: a drawer panel's window docked in the Atmos session moves its drawer again, extensions with full access only; 1.12.2 adds nothing: ui.css's sections and rows look as Settings' cards of rows do now, a heading in sentence case, taller rows with a line between them and the hint shown); 1.13, `atmos.bindings` (inputs and outputs on Settings' board, `"contributes.inputs"` and `"contributes.outputs"`); 1.14 added `atmos.surface.setBar` for extensions with full access and 1.15 takes it away again, with the docked drawer window (extensions with full access only: in the Atmos session a drawer panel's window stays a window, pinned open, and `state.docked` is gone). Everything below is **stable** unless marked
**experimental** (it may still change in a minor version). The calls in
"Extensions with full access only" at the end of this section may change in a
minor version too, and Atmos refuses them to sandboxed extensions.

### This frame

| Call | What it gives |
|---|---|
| `atmos.extension` | `{ id, kind, access, version, standIn }`: which extension this frame belongs to. `standIn` (new, unreleased; absent in SDK 1.12.2 and older) is `true` when the user let a developer folder stand in for this plugin (Settings → Extensions): the frame is that folder's code, unsigned, running as the plugin, so it may show it (a "DEV" badge) |
| `atmos.surface` | `{ type, id, presentation, glass, titlebar }`: `type` is `'panel'`, `'settings'`, `'boot'` or `'effect'` (1.12); `presentation` is `'full'`, `'tile'` or `'window'` (panels) and never changes, since a layout change makes a new frame |
| `atmos.ready` | A promise that resolves once the frame is connected. Entry files already run after it |
| `atmos.surface.onWindows(fn)` | **1.12**, effects only: `fn({ shown, floor, workspace, windows })` now and as it changes. `windows`: the apps' windows on the shown workspace, bottom to top, as `{ id, x, y, width, height }` in the frame's pixels, title bars included, never whose they are; `id` is the effects' own number for a window, the same while it lives. `floor`: the top of Atmos's bar along the bottom while it's there, else `null`. `workspace`: the shown workspace's number, so a window gone while it stays the same was closed or minimised (else `null`). `shown`: false while the effect can't be seen (a fullscreen window, the screen locked): stop drawing. Returns a function that stops |
| `atmos.surface.setWindowArt(art)` | **1.12**, effects only: pixel art on the apps' windows' tops, drawn by Atmos with each window (it moves with it exactly; what's over the window is over it). `art`: `[{ id, scale, width, height, palette, pixels }]`, `id` a window's from `onWindows`; `width` × `height` pixels (at most 1024 × 32), each `scale` points square (1–8; at most 96 points high), sitting on the window's top (its title bar's) from its left edge, cut at its right; `palette` 1–16 colours (`'#rrggbb'`, `'#rrggbbaa'`); `pixels` a `Uint8Array` of palette indices, rows top to bottom. Replaces the last; `[]` clears it, as the effect stopping does. Resolves `true` when Atmos draws it, `false` when it can't here (draw it yourself) |
| `atmos.SDK_VERSION` | `'1.19.0'` (unreleased: drawer panels, `atmos.files.onOpen` and resource providers gone; `'1.18.0'` with `atmos.nowPlaying` gone; `'1.17.0'` with the sidebar surface and `atmos.surface.setMenu` gone; `'1.16.0'` with `atmos.audio` gone; `'1.15.0'` with `atmos.surface.setBar` and the docked drawer window gone; `'1.14.0'` with `atmos.surface.setBar`; `'1.13.0'` before it, `atmos.bindings`); `'1.12.2'` (Atmos 1.1; `'1.12.1'` before ui.css's rows matched Settings' cards, `'1.12.0'` before a docked drawer's window); `'1.11.0'` (Atmos 0.25 and 1.0, `'1.10.0'` before the clipboard's rule, `'1.9.0'` before `files.save` and `atmos.midi`, `'1.8.0'` before `atmos.files`); `'1.7.0'` in Atmos 0.24, `'1.6.0'` in Atmos 0.23, `'1.5.0'` in Atmos 0.22, `'1.4.0'` in Atmos 0.21, `'1.3.0'` in Atmos 0.20, `'1.2.0'` in Atmos 0.17 to 0.19, `'1.1.0'` in Atmos 0.16, `'1.0.0'` in Atmos 0.15 |

### State and events

| Call | What it does | Needs |
|---|---|---|
| `atmos.state.get()` / `set(value)` / `update(patch)` / `onChange(fn)` | JSON state shared by all the extension's frames (at most 1 MB), saved in a file of its own shortly after each change. `update` merges top-level keys in one step, so two frames changing different keys keep both | — |
| `atmos.events.emit(name, payload)` / `on(name, fn)` | The extension's own events. `on('<id>:<name>')` hears another extension's, if it shares them (`exports.events`) | `invokes` for another extension's |

For more than 1 MB, use IndexedDB or `localStorage` in the frame: every
extension has an origin of its own (see "Storage" below).

### Appearance, menus, glass

| Call | What it does | Needs |
|---|---|---|
| `atmos.appearance.get()` / `onChange(fn)` | `{ theme, colorScheme, vars, font }`. The variables and any imported font are already applied to the frame; this is for drawing (a canvas, a chart) | — |
| `atmos.contextMenu.open(x, y, items)` | An Atmos menu at frame coordinates. Resolves with the chosen row's id, the last `{ id, value }` a control changed, or `null`. Background frames can't open menus | — |
| `atmos.contextMenu.close()` | Close the menu this frame has open | — |
| `atmos.surface.trackGlass()` | Panels with `"glass": true`: every element marked `data-atmos-glass="panel"` (or `"shell"`) gets Atmos's frosted glass under it, kept up to date as layout changes. `data-atmos-glass-inset="top right bottom left"` (px) shrinks it; its CSS border radius is used. Leave those areas transparent. Returns a function that stops | `"glass"` on the panel |
| `atmos.surface.setGlass(regions)` | The same by hand: `[{ x, y, width, height, material: 'panel' \| 'shell', radius }]` in frame pixels (`'panel'`: the panel's blur and opacity; `'shell'`: the shell's). At most 24; `radius` at most 40. `[]` clears it | `"glass"` on the panel |

**Menu items** are plain data; Atmos draws them. A menu has at most 50 rows,
labels are cut at 120 characters, and any row may have an `icon` (SVG
markup, of which Atmos keeps only plain shapes).

| Item | Shape |
|---|---|
| A row | `{ id, label, run, checked?, hold?, tone? }`. `checked` shows a tick; `hold: true` asks for a press and hold before it runs; `tone: 'danger'` draws it in the negative colour |
| A row of buttons | `{ type: 'buttons', buttons: [{ id, label, icon?, title?, run }] }` (at most 12): a click runs that button and closes the menu |
| A toggle | `{ type: 'toggle', id, label, checked, run(value) }` |
| A slider | `{ type: 'range', id, label, min, max, step, value, suffix?, zeroLabel?, run(value) }` |
| A number | `{ type: 'number', id, label, min, max, step, value, suffix?, run(value) }` |
| Text | `{ type: 'text', id, label, value, placeholder?, maxLength?, run(value) }`: runs on Enter with the trimmed text, then closes |
| A dropdown | `{ type: 'select', id, label, value, options: [{ value, label }], run(value) }` (at most 50 options) |
| Colours | `{ type: 'colors', id, label, values: ['#rrggbb'], run(value) }` (at most 6) |
| Decoration | `{ type: 'separator' }`, `{ type: 'heading', label }`, `{ type: 'meta', label }` |

Every row and control takes a `label` (shown beside the control) and an
`icon`; `id` is what `open()` resolves with. Controls stay open while they
are changed; add `closeOnChange: true` to close on the first change.

### Inputs and outputs (1.13)

Atmos keeps what's wired to what: its glass to each surface at a strength,
the theme's tint, the shadow, and values that change by themselves. An
extension takes part by declaring **inputs**, values it reads, and
**outputs**, values it gives, in `extension.json`. An input is its own
value (where it starts) until something is wired into it, and then that.
A glass input is wired to Atmos's glass the first time it's seen; a
setting can follow an output (wired before, or by Atmos). Settings' board,
where the user wired anything to anything, went on 27 Oct 2026: the look is
changed where it's seen (hold Super+Ctrl and click), and a way to make a
setting follow an extension's output ("the glass follows Weather") is
coming. An extension reads nothing else of Atmos's this way: only what's
wired into its inputs.

```json
"requires": { "settings.bindings": 1 },
"contributes": {
  "inputs": [
    { "id": "accent", "type": "colour", "label": "Accent", "value": "#8edccd" },
    { "id": "speed", "type": "number", "label": "Speed", "min": 0, "max": 10, "step": 0.5, "unit": "x", "value": 1 },
    { "id": "mode", "type": "choice", "options": [{ "value": "day", "label": "Day" }, { "value": "night", "label": "Night" }], "value": "day" },
    { "id": "background", "type": "glass", "label": "Background" }
  ],
  "outputs": [
    { "id": "level", "type": "number", "label": "Level", "min": 0, "max": 100 }
  ]
}
```

Types: `number` (`min`, `max`, `step`, `unit`: `''`, `'px'`, `'%'`, `'deg'`,
`'s'`, `'ms'`, `'x'`; a value is kept within them), `colour` (or `color`:
`'#rrggbb'`), `toggle` (`true`/`false`), `choice` (`options`, two to 32;
its `value` one of them), `glass` (`{ opacity: 0–100, blur: 0–60 }`, px;
the first time Atmos sees the input it's wired as its panel's glass is,
a wire the user sees and can take out; with nothing wired it's solid).
At most 16 inputs and 8 outputs; an `id` is lowercase letters, digits and
`-`. A wire fits an input of its type (a choice only one with an option in
common).

A wire into a number, colour or glass input has a level (0–100%: a
surface's Glass on its inspector): how much of the source's value the input takes, mixed
with what it is unwired -- its own value, a glass from solid. Your frame
gets the mixed value; a switch or a choice is all or nothing.

| Call | What it does |
|---|---|
| `atmos.bindings.inputs()` | Its inputs now: `{ id: value }` |
| `atmos.bindings.onInputs(fn)` | `fn(inputs, changed)` as any of them changes (`changed`: the ids). Returns a function that stops |
| `atmos.bindings.set(output, value)` | One of its outputs given a value of its type (refused otherwise: a `TypeError`); whatever it's wired to follows. What it gave last is kept, so what it's wired to doesn't jump back when Atmos starts again |

Each input also sets custom properties on every frame of the extension:
`--atmos-input-<id>` (a number with its unit, a colour, `1`/`0`, a choice's
value), a colour's `--atmos-input-<id>-rgb` too (`r,g,b`), and a glass's
`--atmos-input-<id>-opacity` (0–1), `--atmos-input-<id>-blur` (px) and
`--atmos-input-<id>-rgb` (the colour it's over: its panel's), so CSS alone
can use them:

```css
main { background: rgba(var(--atmos-input-background-rgb), var(--atmos-input-background-opacity)); }
```

### Network, location, lifecycle

| Call | What it does | Needs |
|---|---|---|
| `atmos.fetch(input, init)` | `fetch()`, made by Atmos for the frame: for APIs the frame can't read itself because they send no CORS headers. Same arguments and result as `fetch()` | the host in `permissions.network` |
| `atmos.location.get()` / `onChange(fn)` | The location the user set in Atmos (the Location service's settings: Settings → Extensions → Location → Settings), read-only: `{ lat, lon, label, mode }` (`mode` is `'auto'` or `'manual'`), or `null` when none is set or the Location service isn't installed. It's a service since Atmos 0.21: list it as a dependency (`"location": "^1.0.0"`) so it comes with your extension | `"invokes": ["service:location"]` |
| `atmos.lifecycle` | The frame's lifetime, for cleaning up after it (below) | — |

**`atmos.fetch()` rules.** Atmos's main process makes the request, and
checks everything again there:

- `https://` only, on the default port, to hosts in `permissions.network`.
  Every redirect is checked the same way, and an `Authorization` header
  doesn't follow a redirect to another host.
- Never a private or local address (this computer, the local network,
  Tailscale's range), checked on the address actually connected to.
- No cookies and none of the user's credentials: only what the frame sends.
  Headers only a browser sets (`Cookie`, `Host`, `Origin`, `Referer`,
  `Sec-*`…) are dropped, and `Set-Cookie` never comes back.
- Limits: 30 s per request (from when it gets its turn), 5 MB up, 10 MB
  down after decompression. Six requests run at once per extension and up
  to 24 more wait (32 MB of bodies at most); beyond that, and beyond 32 in
  flight from one frame, a request is refused at once.
- It rejects with a `TypeError` for network failures (as `fetch()` does),
  an `AtmosPermissionError` for an undeclared host, a `TimeoutError`, or an
  `AbortError` when its `signal` aborts.

A frame's own `fetch()` still works for APIs that do send CORS headers, and
for WebSockets.

**`atmos.lifecycle`** cleans up what a frame hands to things that outlive
it (a listener on the background frame's objects, a timer, a request in
flight):

| Member | |
|---|---|
| `signal` | Aborts as the frame goes: pass it to `fetch()`, `addEventListener` and your own work |
| `onCleanup(fn)` | Run `fn` as the frame goes (the last added runs first). Returns a function that cancels it. Handy with anything that returns an unsubscribe: `atmos.lifecycle.onCleanup(atmos.state.onChange(render))` |
| `listen(target, type, fn, options)` | `addEventListener`, removed as the frame goes; returns a function that removes it now |
| `setTimeout(fn, ms)` / `setInterval(fn, ms)` | Cleared as the frame goes |

### Wallpaper and audio

| Call | What it does | Needs |
|---|---|---|
| `atmos.wallpaper.set(file)` / `get()` / `onChange(fn)` | Set an image `File` or `Blob` as the wallpaper; `{ thumbnail, canRestore, mode, opacity }` now and whenever it changes (`thumbnail` is a small JPEG data URL, for sampling colours, and `null` with no wallpaper). `mode` and `opacity` are **deprecated** since 1.7: always `'wallpaper'` and `100`, since Atmos has no see-through window (`'transparent'` is never reported). Atmos keeps the image yours replaced, and Settings → Appearance says "Set by Weather" with a Restore previous button | `"invokes": ["service:wallpaper"]` |
| `atmos.wallpaper.restore()` **1.1** | Put back the wallpaper your image replaced. Resolves `false` when the image showing isn't yours (the user or another extension changed it since); `canRestore` says beforehand. After several extensions in a row, what comes back is still what the user had | `"invokes": ["service:wallpaper"]` |
| Sound: your own `<audio>` | Nothing of Atmos's. In a boot frame it plays for the whole session, whatever panels come and go. It can load a `Blob`/`File`. |

### Other extensions

| Call | What it does | Needs |
|---|---|---|
| `atmos.call('service:x', method, ...args)` | A method another extension's background frame exposes (waits up to 15 s for that frame to start; a call that gets no answer in 2 minutes fails with a `TimeoutError`, unless it's your own extension's frame) | `invokes`, and the method in its `exports.methods` |
| `atmos.expose({ method() {} })` | From `boot.js`: offer methods to `call()`. Arguments and results must be structured-cloneable (no functions or DOM nodes). A method declared with `function` (or method shorthand) reads who calls as `this.caller` (`'plugin:<id>'`, as Atmos checked it, never what the caller says) | — |
| `atmos.library('service:x', file)` | The URL of a library's module, to `import()` into this frame | `invokes` |
| `atmos.invoke('service:x', channel, ...args)` | An extension with full access's main-process handler: the extension's own, or one another shares | `invokes`, and the handler in its `exports.ipc` |
| `atmos.listen('plugin:<id>', channel, fn)` | Events a `main.cjs` sends with `context.send()`; `fn(...args)`. Returns an unsubscribe function | `invokes` and `exports.events` for another extension's |

An extension's own frames can always `call`, `invoke` and `listen` to
itself (`'plugin:<own id>'`) without declaring anything.

### Small things

| Call | What it does | Needs |
|---|---|---|
| `atmos.clipboard.writeText(text)` / `writeImage(pngBlob, text?)` | Write the clipboard, only just after the user used this frame (**1.11**): within five seconds of a click or key in it (the frame writes it itself: Chromium lets only the frame with the keyboard do that, after a click or key of its own), or of a choice in its own Atmos menu (`contextMenu.open`: the choice runs while Atmos has the keyboard, so Atmos writes it), or of the user running one of its commands (the launcher's Enter, a media key: Atmos copies text then, from any of its frames, the background one included; not a picture). A "Copy" that fetches first still copies, if within the five seconds. Anything else (a timer, a background frame, a click in another extension's frame) rejects with a `NotAllowedError` ("the clipboard is written only after you click or type in Weather") and writes nothing, so clipboard history keeps nothing either | — |
| `atmos.panel.show()` | Switch Atmos to this extension's panel | — |
| `atmos.shortcuts.list(group?)` | **1.8.** Atmos's keyboard shortcuts as Settings → Keyboard lists them, to show in your own page (Atmos Browser's new tab shows its own): `[{ group, title, rows: [{ id, label, display, keys }] }]`, `group` `'atmos'` (anywhere in Atmos) or `'browser'` (in Atmos Browser); a group's name gives that one only (`[]` for none). `keys` is each way to press it as key names (`'Ctrl+L, F6'` → `[['Ctrl', 'L'], ['F6']]`). Read only and synchronous: Atmos sends the same rows to every frame as it connects, so nothing is asked, it can't change a key, and it says nothing about other extensions. Copies: change them as you like. `[]` on an Atmos before 0.25 | — |
| `atmos.notifications.show({ title, body?, tag?, silent? })` | **Experimental.** A system notification, shown by Atmos for the frame (Chromium refuses the `Notification` API in frames). Resolves `true` once shown, `false` where there's nothing to show it: always in the Atmos session, which has no notifications (3 Nov 2026), so anything your user must see needs another way to reach them | `"notifications"` in `permissions.browser` |
| `atmos.notifications.onClick(fn)` | **Experimental.** The user clicked one of this extension's notifications: `fn({ tag })` in every frame of it, after Atmos comes to the front. Never in the Atmos session, where none is shown | — |

### Saving a file, and MIDI keyboards (1.10)

**A file the user names.** `atmos.files.save()` opens Atmos's own save
dialog ("Save a file from Weather"), in Music for audio, Pictures for
images, Videos for video, else Downloads, with the name you suggest
(cleaned: no folders, the type's extension added). It opens only right
after a click or a key in your frame (the frame has the keyboard, and
within five seconds you clicked inside it, or Chromium gave it a key; a
click in another frame doesn't count, whoever has the keyboard after it): otherwise it's refused
with a `NotAllowedError`, never a dialog out of nowhere. From a panel or
a settings page, never a background frame (`boot.js`). Nothing
to declare. You hand over the bytes and get back the name they gave it,
never where it went.

| Call | What it does |
|---|---|
| `atmos.files.save({ name?, type?, data })` | Asks, then writes `data` (a Blob, an ArrayBuffer or typed array, or text). Resolves `{ name }`, or `null` if they cancelled |
| `atmos.files.save({ name?, type? })` | Asks only. Resolves `{ name, write(data) }` or `null`: `write` once, within ten minutes, so a song can render after its file is chosen. Written whole or not at all (beside it first, then put in place); 1 GB at most, refused before any bytes are read; one write of yours at a time (another waits for it) |

```js
button.addEventListener('click', async () => {
  const file = await atmos.files.save({ name: `${song.title}.wav`, type: 'audio/wav' });
  if (!file) return;                       // cancelled
  await file.write(await renderWav(song)); // takes a while: the file was chosen already
});
```

**MIDI keyboards and controllers.** Declare `"midi"` in
`"permissions.browser"` (approval lists it as "Hear what your MIDI
keyboards and controllers play"). Atmos opens MIDI itself and hands your
frames channel messages only (notes, pressure, controls, program changes,
pitch bend), input only: never system-exclusive or other system messages,
which can change a device's settings or firmware. Your frame has no Web
MIDI of its own (Chromium gives Web MIDI only with system-exclusive
messages), and `navigator.requestMIDIAccess()` is refused there.

| Call | What it does |
|---|---|
| `atmos.midi.onMessage(fn)` | `fn({ data, input, at })` for each message: `data` is `[status, data1, data2?]` (`0x90` note on, `0x80` note off, `0xB0` control…, the low four bits the channel), `input` the device's name, `at` when it came (ms, as `performance.now()`). Returns `stop()` |
| `atmos.midi.inputs()` | `[{ id, name, manufacturer, state }]`; `[]` where the system has no MIDI |
| `atmos.midi.onInputsChange(fn)` | A device plugged in or out: `fn(inputs)`. Returns `stop()` |

The fake Atmos plays notes with `atmos.fake.playMidi([0x90, 60, 100])`
(through the same filter) and lists devices with `atmos.fake.midiInputs`;
`atmos.fake.click()` before `files.save()` stands for the user's click
(`click({ answer: null })` for Cancel), and `atmos.fake.saved` holds what
was written. The fake writes the clipboard as Atmos does (1.11): within
five seconds of `atmos.fake.click()` or a choice from `contextMenu.open()`
(`atmos.fake.chooseFromMenu()`), or text within five seconds of
`atmos.fake.runCommand()`, from any frame; otherwise never from a
background frame.

### Commands in Atmos's bar (1.3)

The bar lists your command by what its `about` says, with no `rev/` ("Play a song from your library"), so write `about` as the row's name. It's found by its name, its aliases and the words of its `about`; `rev/` in front is still taken, and typing it in your field (`atmos.commands.field`) still hands over to the bar.

Atmos's launcher (Super, or Alt+\\ from anywhere) takes commands: Atmos's own
(`settings [page]`, `extensions`, `switch <panel>`, `wallpaper paste|choose`,
`reload`) and those extensions declare. Every command is listed, under its
extension's name, by what's showing: the panel the bar is for, other panels on
screen, Atmos's own, then the rest by name.
Once a
name is typed: Atmos's commands, panels and pages of Settings whose name
starts so, an extension's command called exactly that, panels and pages
with a later word that starts so (`rev/play` finds Music), then
extensions' commands that start so, so no command can push Atmos's own
places down. A command's row says whose it is (a sandboxed extension's
name). When two extensions declare one name, both are listed:
typed in full, the one listed first runs (what's on screen first), or, in
a bar an extension opened with its text, that extension's own; choosing
the other's row runs that one, and its suggestions then say whose they
are. What's typed after a command's name goes to its extension alone.

Declare each command in `extension.json`, at most 30, beside the surfaces:

```json
"contributes": {
  "panel": { "label": "Chat" },
  "commands": [
    { "name": "go", "args": "room or person", "about": "Open one of your rooms", "takesArgs": true, "suggests": true },
    { "name": "mute", "about": "Mute this room" }
  ]
}
```

| Key | What it is |
|---|---|
| `name` | What's typed after `rev/`: a-z, digits and `-`, 30 at most. Atmos's own names (`settings`, `extensions`, `switch`) aren't allowed |
| `args`, `about` | A hint of what follows the name, and a line saying what it does (plain text) |
| `takesArgs` | It takes something after its name: Enter on the command gives it a space to type it, rather than running it at once |
| `aliases` | **1.6.** Other names it's found and run by, at most 3: a `play` command with `["pause"]` is run by `rev/pause` too, so `rev/pause` is the same command, listed once. Not Atmos's names, nor another of your commands'. The handler always hears its own `name` |
| `suggests` | It lists choices as you type (below): Enter gives it a space too, then runs the row chosen |

Settings shows a sandboxed extension's commands on its approval card
("Adds commands to Atmos's command bar: go, mute").

Then handle them, in the frame that can do them. A background frame's
handlers work whatever is showing; a panel's while the panel is open. When several of your frames handle a
command, the one on screen runs it; when none does (its panel isn't open),
the bar says to open yours. Handle them in your background frame if they
should work from anywhere (Matrix Chat's, Music's, Finance's and Atmos
Browser's do).

**Show your panel only when the result is something to look at.** A chart
or a room you opened, yes (`atmos.panel.show()`); music played, a tab
closed or a setting changed, no: the bar says what happened where it was,
and the user stays where they are. The user can ask otherwise (Atmos
0.20.1): Shift+Enter runs your command and then shows your panel, and
Alt+Enter runs it where they are, `atmos.panel.show()` doing nothing while
it runs. Your `run` hears which as `go` (`true`, `false`, or absent for a
plain Enter); with `false`, do what you'd have shown so that it's there
when your panel next shows.

```js
atmos.commands.handle('go', async ({ args, value }) => {
  await openRoom(value);
  await atmos.panel.show();
  return { done: 'Opened.' };
}, {
  suggest: ({ args }) => rooms.filter(room => room.name.includes(args)).map(room => ({
    title: room.name, sub: room.topic, action: 'Open', value: room.id, complete: room.name,
  })),
});
```

| Call | What it does |
|---|---|
| `atmos.commands.handle(name, run, { suggest })` | `run({ args, value, options, go })` when the command is chosen: `args` is what follows its name, `value` the chosen row's, `options` your options' values as the user left them, `go` Shift+Enter (`true`) or Alt+Enter (`false`), if either (above). Return nothing (the bar closes), `{ done }` (a line shown where the bar was), `{ keep: true, done? }` (it stays open), or `{ fill, options?, done? }` (the bar takes that text and option values: a next step), or throw (the bar shows the error). `suggest({ args, options })` returns rows, or `{ rows, options }`. 2 s to list, 15 s to run. Returns a function that stops handling it |
| `atmos.commands.bar(element)` | Panels: the bar along the bottom of your panel (`.atmos-bar`, below). The command bar opens over it while the keyboard is in your panel; without one Atmos lays a bar of its own along the panel's bottom. One per frame. Returns `stop()` |
| `atmos.commands.field(input, { options })` | A text field of yours that also takes commands (a message bar): `rev/` typed into it opens the bar there with what's typed, so commands have one list in one place. Keys typed before the bar has the keyboard follow it (while nothing has been typed in the bar), and Enter in that moment sends nothing from your field; when the bar closes, the field has the keyboard again. If the bar can't open, the text stays. To hand over text of your own (Enter in an empty view: `rev/go <what was typed>`), put it in the field and send an `input` event. `options` presets your command's option values. Returns `stop()` |
| `atmos.commands.open(text, options?)` | Open the bar with `text` yourself. Only while your frame has focus and the user has just typed or clicked. `options` presets your command's option values |
| `atmos.commands.refresh()` | Your suggestions changed (results arrived late): the bar asks again |

Rows are `{ title, sub?, action?, value?, complete?, danger? }`, `{ heading }`
or `{ note }`: plain text, at most 50. `value` comes back to `run`;
`complete` is what Tab types after the name (without it, Tab moves on);
`danger` marks a row that destroys something. Options are drawn above the
rows, at most 8: `{ id, type: 'toggle', label, value }`,
`{ id, type: 'select', label?, value, options: [{ value, label }], style: 'chips' | 'dropdown' }`
or `{ id, type: 'text', label?, value, prefix?, suffix?, placeholder? }`.
A change asks `suggest` again with the new values. While the user types,
the bar shows your last answer (dimmed) until the next arrives; Enter
waits for the answer to what's typed now (a click runs the row as shown).
A `danger` row runs only once it has been in the list half a second, by
Enter or a click: sooner, the bar says to press Enter (or click) again,
and an Enter pressed before the row showed never runs it.

What an extension puts in the bar (`field`, `open`, a result's `fill`) is
text, kept as sent. While any of a command's name it typed is there (typed
on, or partly backspaced), the bar chooses none of another extension's
rows for the user, as the first row or by Tab; they pick one with ↑↓ or a
click. In a bar an extension opened, or while text one put there is in
it (even a bare `rev/`), another extension's `danger` rows are never
chosen for the user, whoever typed the name. So an extension
can't line up another's command (Matrix Chat's `rev/leave`) for the
user's next Enter; the cost is that another extension's command typed fast
into your field (or pasted) needs ↓ before Enter. Your preset options
apply to your own commands only. Atmos cleans what a frame sends and draws
it as text, never as markup; a row's `value` is only handed back to you,
so it comes back as you sent it.

A message bar that also takes commands needs the `rev/` prefix to tell the
two apart; in Atmos's own bar it's optional (`switch finance`).

### Looking like Atmos: `ui.css` (1.1)

The rows and controls of Atmos's own Settings pages are in a stylesheet
every frame can use, so a settings page (in its window, over its panel)
looks like Atmos's own settings without matching them by eye:

```css
@import url("/__atmos/ui.css");
```

```html
<section class="atmos-section">
  <div class="atmos-row">
    <span class="atmos-label">Stars <small>Shown over the sky</small></span>
    <span class="atmos-control"><input type="checkbox" class="atmos-switch" aria-label="Stars"></span>
  </div>
</section>
```

| Class | For |
|---|---|
| `atmos-section`, `atmos-heading` | A group of rows, and a heading like Atmos's section headings |
| `atmos-row`, `atmos-label` (a `<small>` in it is a hint), `atmos-control` | A row: label left, control right |
| `atmos-switch` | An `<input type="checkbox">` drawn as Atmos's on/off switch |
| `atmos-slider` with `atmos-range` and an `<output>` | A slider and its value |
| `atmos-select`, `atmos-input`, `atmos-button`, `atmos-segmented` | A dropdown, a text field, a button, a choice of a few buttons (`.active` or `aria-checked="true"` marks the chosen one) |
| `atmos-status` (`.ok`, `.err`), `atmos-details` | A line of status; rows that fold away under a `<summary>` |
| `atmos-bar`, `atmos-bar-input` (1.3) | A panel's bottom bar, as Atmos's own: 54 px, as tall as the taskbar, a hairline on top. Give it `data-atmos-glass="shell"` for Atmos's shell glass, and `atmos.commands.bar()` it |

It styles only elements with these classes, and follows Atmos's theme.
`/__atmos/ui.css` is served to every frame in Atmos 0.16 and later.
Paths in a frame are relative to the extension's files only in its
modules and stylesheets (`new URL('./x.css', import.meta.url)`): the
document itself is `/__atmos/frame.html`, so `<link href="./x.css">` from
a script doesn't find your file.

### Tabs dragged along a strip: `tab-drag.js` (Atmos 2.0.14)

```js
import { tabDrag } from '/__atmos/tab-drag.js';
const drag = tabDrag(strip, {
  items: '.my-tab', ignore: '.my-tab-close',
  key: el => el.dataset.id,                 // the same tab across a redraw
  onDrop(el, from, to) { /* take the order, draw the strip again */ },
});
// in your render(): if (drag.dragging) return;
```

As Atmos's own tabs (Files, Terminal) and the taskbar's apps: past 6 px a
press is a drag, the tab follows the pointer, the others slide aside (your
CSS: a `transform` transition on the tabs while the strip has
`is-dragging`; the held one has `dragging`), and on the drop every tab
glides to its place and the drop's click is swallowed. Also `onPress`,
`onStart`, `onRelease`, `capture: 'move'`, `glide: false`, and the two
class names (`strip`, `held`). Atmos 2.0.14 and later.

### Keeping work alive: the background frame and views

Panels and settings pages come and go, and each is a separate page. Anything that
must outlive them or be shared between them (a socket, a poller, a player,
a cache) belongs in `boot.js`, which runs for the whole session.

**One engine, many views.** Make the background frame the engine: it
fetches and polls, `emit()`s what changed, and `expose()`s a `snapshot()`
for frames that open later. The panel and settings page are views: they apply
what the engine publishes and never fetch themselves. They `call()` the
engine's `ready()` first.

- Publish what changed, not everything: number the engine's data with a
  revision, send a newly opened view a full `snapshot()`, and after that
  only the change since the last event. A view that sees a gap in the
  revisions asks for a snapshot.
- Revisions start again when the engine does (Atmos restarts, and a
  developer folder reloads every frame on save, `boot.js` included), so a
  view that ignores anything older than what it has would ignore
  everything. Give each run of the engine an epoch (a random id made when
  it starts) and send it with every revision; a view that sees a new epoch
  takes a fresh snapshot.
- `call()` waits for the engine's frame to `expose()` its methods (up to
  15 s), not for its data. Expose once `snapshot()` has something to give,
  or have `ready()` and `snapshot()` await the engine's own start. Another
  extension's frames can start before yours (start order is alphabetical),
  and would otherwise get an empty snapshot.
- Keep settings in `atmos.state` with each field its own top-level key
  (Finance uses `ns:<namespace>:<field>`), so every frame sees every change
  and writes only the fields it changed. `update()` merges top-level keys in
  one step; writing a whole object from a frame's own copy would undo
  another frame's change. Something too big for state (an imported font)
  goes in the origin's `localStorage`.
- Finance is the reference: its engine (`frame-engine.js`) runs in its
  boot frame, and its panel follows it (`frame-panel.js`).

**Several frames, one extension.** Frames that used to share one page's
memory can run the same code in different roles: preferences in
`atmos.state` (every frame gets `onChange`), larger data in the origin's
storage (other frames see `storage` events), and changes announced with an
event. A settings page that needs the panel to do something (an import)
records the request in state and calls `atmos.panel.show()`, so a panel
that is only just starting still sees it.

Whatever a view hands to something that outlives it, clean it up with
`atmos.lifecycle`.

**Views in another window.** In Atmos's Linux session with the shell's
windows, an extension's frames may be in different windows: a panel in a
window of its own, its settings page in another, its boot frame in a
hidden one. Between windows only plain data crosses (a call's arguments and
answer, an event, state): a `Blob`, a `File` or a live object doesn't. So
a view reaches the engine with `call()`, follows it with events, and sends
bytes as text (base64) when it must; the pattern above already works
across windows unchanged. `background()` (extensions with full access only) finds
the engine only in the same window: Atmos Browser and Matrix Chat keep
their panel beside their engine, in their own window, and their other
views use `call()` and events (Atmos Browser's `src/ui/engine-remote.js`, Matrix
Chat's `src/engine-api.js` and `src/ui/engine-remote.js`).

### Storage

Each sandboxed extension has an origin of its own
(`atmos-ext://plugin-<id>` or `atmos-ext://service-<id>`). An origin is a
storage partition and a process: all of the extension's frames share its
`localStorage` and IndexedDB, and no other extension can read, overwrite or
script them. `atmos.state` is kept in a file of its own
(`extension-state/<kind>-<id>.json` in Atmos's user data).

### What a frame can't do

- Read or script the Atmos page, other extensions' frames, `window.atmos`,
  `window.atmosCore` or Electron.
- Connect to hosts outside `permissions.network`, or load Atmos's own
  resources (`atmos-app:`). Its Content-Security-Policy refuses them.
- Navigate itself away from its origin, navigate Atmos, open windows or
  dialogs (`alert`, `confirm`, `prompt`: use your own interface), or embed
  frames. Links and `window.open()` to the web open in Atmos Browser (or
  in the user's default browser, when they turned that off): the SDK hands
  them to Atmos. A **sandboxed** extension's link opens straight away only
  after a click or key in its own frame; one from a timer, a background
  frame or a tap makes Atmos ask the user first ("Weather wants to open
  example.com"), and the user can block its links until a restart. Open
  links from a click handler, not on load or on a schedule (Atmos 0.19.4).
- Listen for keys pressed outside it.
- Use browser permissions it didn't declare (and the user didn't approve).
- Draw outside its surface or catch input outside it. Only Atmos draws
  across the workspace.

Atmos's own keys are Atmos's in every frame, even while typing in a field:
Alt+` (switch panels) and Alt+\ (the launcher). The SDK takes them before any of your code
sees them, so you can't use them, and they type nothing. The full list is
in Settings → Keyboard (and `core/js/core/keymap.mjs`; `atmos.shortcuts`
gives it to show, SDK 1.8). Everything else is
yours: Tab, Ctrl+Tab, Ctrl+Shift+V and any other key.

Other keys pressed inside a focused frame that aren't typing are passed on
to Atmos after your code has seen them: modifier combinations, F-keys,
Escape (one press closes the topmost thing: a menu, the switcher,
Settings), and a key an extension with full access's background frame declared
(none does now) outside fields and buttons. A key the frame handled
itself (`preventDefault()`) stays its own; a declared key it didn't handle
is Atmos's only (the frame doesn't also scroll). Ctrl+R in a frame reloads
that frame.

### Extensions with full access only

These are for extensions outside the sandbox. Atmos refuses them to sandboxed
ones, and they may change in a minor version.

**The Location service's calls (1.4).** `atmos.location.publish(location)`
(where you are, for readers; `null`: not set), `takeEarlier()` (the
location Atmos kept itself before 0.21, or `null`), `forgetEarlier()` (the
service has saved it: Atmos's copy goes, once the service's state is on
disk) and `allowDetect()` (after a real click on its Detect button, its
frame may use the browser's location for 15 s) are refused to anything but
`service:location`.

**Boot keys.** `"keys": ["Space"]` on the boot contribution:
`KeyboardEvent.code` values its frame hears with `atmos.surface.onKey(fn)`
(`fn({ code })`) wherever they are pressed in Atmos, except in a text field
or a frame that uses the key itself. No extension declares one now: Now
Playing's Space (play/pause for whatever plays, from when Atmos was mostly a
music player) went in its 1.3.0, so Space is always the panel's own.

**Live objects from the engine.** `atmos.background({ timeout })` resolves
with the `window` of the extension's own background frame once it has
started (waiting up to 15 s, or `timeout` ms), for views that use the
engine's live objects rather than snapshots (a chat timeline of thousands
of events, say). The extension's frames share its origin, so this is a
same-origin window in the same process. Objects from it belong to that
realm (`instanceof Array` is false for its arrays; use `Array.isArray`),
and a view must remove every listener it gives them when its frame goes
(`atmos.lifecycle`).

**Web pages (1.2, Atmos 0.17).** With `"permissions": { "web": true }`, an
extension with full access shows web pages in its panel: Atmos Browser does. The
pages are Core's, not the extension's (section 7, "What is enforced"):
each open tab's page is a `<webview>` Core keeps in a layer under the
panel, in a browsing session of its own, and the main process decides what
it may load and do. The extension names its tabs (1–64 letters, digits,
`-` or `_`), says which one shows and where, and hears what pages do.

| Call | What it does |
|---|---|
| `atmos.web.open(tabId, { url, private })` / `close(tabId, { sleep })` | A page for the tab, loading `url` (`private: true` for the in-memory session); the page goes (the tab is the extension's to keep), its `beforeunload`, `pagehide` and `unload` first. With `sleep: true` (putting a background tab away), only if the page lets go: one with unsaved changes stays, without a dialog, and it resolves `false` |
| `atmos.web.show(tabId \| null)` / `list()` | Which tab's page the panel shows; the pages open, with their state |
| `atmos.web.setSurface({ x, y, width, height, over })` / `setSurface(null)` | Panel only: where the page goes, in the frame's pixels. The frame is cut away there, so the page shows through; `over` (up to 8 rectangles) is where the frame draws over the page itself (suggestions, prompts), and keeps. The page follows the panel through layout changes; a panel frame that goes takes it off screen |
| `atmos.web.navigate(tabId, url)`, `back`, `forward`, `reload(tabId, { hard })`, `stop`, `zoom(tabId, 'in' \| 'out' \| 'reset')`, `find(tabId, text, { forward, findNext })`, `stopFind`, `print`, `mute(tabId, muted)`, `edit(tabId, 'copy' …)`, `download(tabId, url)`, `copyImage(tabId, x, y)`, `focus`, `state` | What a browser does to a page. `navigate` is checked in the main process like any navigation; zoom is kept per site. A page's state has `blocked` (ads and trackers blocked on it) and `shield` (`'on'`, `'off'`, `'disabled'` or `'none'`) |
| `atmos.web.shield(tabId, on)` / `blocked(tabId)` | The site's shield: `false` lets its ads and trackers through, `true` blocks them again (kept per site; a private tab's choice stays with the private session); what was blocked on the page, `{ count, hosts }` |
| `atmos.web.adblock.status()` / `update()` | The ad and tracker blocker: `{ enabled, state, error, updatedAt, rules, total, lists }`; checking every list now |
| `atmos.web.onEvent(fn)` | What pages do, `{ type, tabId, … }`: `opened`, `closed`, `state`, `navigated`, `progress`, `favicon`, `load-failed` (with `certificate`), `refused`, `crashed`, `memory` (`bytes`: the page's process passed 2 GB, then each 2 GB more; Atmos 0.19.2), `find`, `fullscreen`, `context-menu`, `command` (the browser's shortcuts, taken before the page sees them), `open-tab`, `open-link` (a link from the rest of Atmos, when the user turned that on; `background` when there was no click in Atmos just before), `popup-blocked` and `download-blocked` (a page tried one without a click, or, with `insecure`, a secure page's download over plain http; `url` to open or fetch it, as Core's own), `https-fallback` (`url`, `site`: Atmos tried the page over https first and it loads over http; `redirected` when the site sent it back itself; Atmos 0.19.2), `download`, `download-removed`, `permission-request` (`origin` is the page's site, whichever frame asks), `permission-settled`, `external-request` (`site`, the asking page's), `private-ended`, `adblock` (the blocker's status changed), `media` (1.4: what plays in the page, `{ title, artist, album, artwork, playing, position, duration, actions }` from its Media Session and media elements, in the page's own words checked by Atmos, `artwork` a JPEG Atmos drew from the page's image; `null` when nothing does any more; `userActed`: the user acted in the page, or moved it from the browser, in the 5 seconds before) |
| `atmos.web.media(tabId, action, value)` | 1.4: what plays in the page: `'toggle'`, `'next'`, `'previous'` or `'seek'` (`value` in seconds), as its `media` event lists. Done through the page's own Media Session handlers where it has them, as Chrome's media controls do, else on the media element |
| `atmos.web.permissions.respond(requestId, { allow, remember })` / `list()` / `set(origin, name, 'allow' \| 'block' \| null)` | Answer a site's request (the extension draws the prompt; Atmos keeps the answer per site); the remembered answers, to show or take back. Besides the prompted permissions, `ads` (the site's shield down) and `popups` (its pop-ups allowed without a click), each only ever `'allow'` |
| `atmos.web.external.respond(requestId, allow)` | Answer a link to another program (`mailto:`…) |
| `atmos.web.downloads.list()` / `open(id)` / `show(id)` / `cancel(id)` / `pause(id)` / `resume(id)` / `remove(id)` | This session's downloads. `open` refuses a program or script |
| `atmos.web.options()` / `setOptions({ openLinks, askWhereToSave, blockAds })` / `clearData({ cookies, cache, siteSettings })` | "Open links in Atmos Browser" (on by default from Atmos 0.18; off before), asking where to save, blocking ads and trackers (on by default); clearing the ordinary session's data (`siteSettings` includes the shields) |

**Its own origin.** An extension with full access with `"isolation": "origin"` has
`atmos-ext://first-party-<kind>-<id>` to itself. Without it, extensions with full access
share `atmos-ext://first-party`, and with it each other's storage
and frames. Every bundled plugin has it; the bundled services are libraries,
with no frames of their own.

**Leaving the shared origin.** An extension with full access that kept data in the
shared origin lists it, and Atmos carries it across:

```json
"isolation": "origin",
"legacyStorage": {
  "sharedOrigin": {
    "indexedDB": ["finance-assets"],
    "localStorage": ["finance:state:*", "atmos:charting-*"]
  }
}
```

- At the first start with this manifest, before any of its frames open,
  Atmos copies those databases (schema and every record, Blobs included) and
  keys (exact names, or `"prefix*"` of at least four characters) into the
  extension's own origin, then counts what arrived.
- If the copy fails, the extension runs from the shared origin that
  session, Settings → Extensions says so, and Atmos tries again at the next
  start.
- Atmos deletes the shared copies at a later start, once the extension has
  run from its own origin. It touches nothing it wasn't told about. The
  record is `extension-origin-moves.json` in user data.
- `"sharedOriginIndexedDB": ["name", "prefix*"]` deletes databases from the
  shared origin once, without copying (for an extension that starts afresh,
  as Matrix Chat did); recorded in `shared-origin-cleanup-v2.json`, and a
  changed list runs again.

**Data from the Atmos page.** Extensions that moved into frames from the
page (before Atmos 0.12) read their old data once. `"legacyStorage"` lists
what, and these read it:

| Call | What it does |
|---|---|
| `atmos.legacy.readIndexedDB(name)` | A database listed in `"legacyStorage": { "indexedDB": [...] }`: `{ version, stores: { name: [[key, value], …] } }`, or `null`. An entry `{ "name": "db", "keys": ["prefix*", "exact"] }` returns only matching records |
| `atmos.legacy.readState(namespace)` | A state namespace listed in `"state"`, or `null` |
| `atmos.legacy.readLocalStorage(keys)` | Keys listed in `"localStorage"` (a `"prefix*"` entry returns every match): `{ key: value \| null }` |
| `atmos.legacy.deleteIndexedDB()` | Delete the page databases listed in `"deleteIndexedDB"` (names, or `"prefix*"` of at least four characters). Resolves the names deleted |

**Saved layouts.** `"legacyId": "old-panel-id"` on a panel keeps
the id it had before the extension moved into frames, so saved layouts,
order and visibility still apply.

## 5. Services and libraries

A **service** owns a lifecycle and offers something to others. A
**library** is code that others import; it can't own a lifecycle, an
interface or privileged state.

| | Service | Library (`"library": true`) |
|---|---|---|
| Runs | Once per session, as itself: `boot.js` in its own background frame, and (with full access) `main.cjs` in the main process | Once per consumer frame, inside it |
| Identity, permissions, storage | Its own | The consumer's |
| Lifecycle | Starts, stops and keeps running | None: nothing runs until a consumer imports and calls it |
| Interface | May contribute panels and a settings page | None of its own; it may render into elements the consumer passes it |
| State | May keep state, shared by all its consumers | None it keeps; the consumer passes state in |
| Privileged access (files, IPC, Electron) | Through `main.cjs` and its permissions, on the approval's "full access" | Never directly; only through a route the consumer hands it |
| Consumers reach it with | `call()` (methods its background frame exposes), events, `invoke()` (its IPC), as far as it shares them (`exports`) | `import()` of `atmos.library()` |

**Choosing.** Use a library for pure computation and rendering: conversion,
formatting, parsing, charts. Use a service when something must exist once
for everyone (a rate poller, a socket, a cache), outlive a view, hold shared
state, or touch privileged APIs. Each consumer gets its own copy of a
library's module state, so anything that must be shared is a service.

**Library rules**

1. **It imports only its own files**, by relative path: no `atmos-core`, no
   `atmos-sdk`, no other extension, no bare packages.
2. **No entry points.** No `boot.js`, `panel.js`, `settings.js` or
   `persist.js`, no `"contributes"` and no `"runtime"`.
   Atmos never runs a library's files itself and gives it no frames.
3. **No Atmos globals** (`window.atmos`, `window.atmosCore`). What it needs
   from Atmos, the consumer passes in (a function, a store, an element).
4. **No state of its own.** It doesn't write `localStorage`,
   `sessionStorage`, IndexedDB or cookies, which would land in the
   consumer's storage under the library's name. It takes values as
   arguments, or a store object from the consumer. In-memory caches that die
   with the document are fine.
5. **It runs with the consumer's permissions.** A host the library contacts
   must be declared by the consumer (and by the library, for the audit);
   so must a browser permission it needs. A library's own declarations are
   for the audit and Settings only. A consumer also declares
   `"invokes": ["service:<id>"]` to import it.

**A service with a library.** An extension may be both: a service side in
`main.cjs` that does the privileged work, and library modules that are its
client. The consumer gives the library the route to the service:

```js
// A service whose main.cjs does the work; client.js is its library.
const example = await import(await atmos.library('service:example', 'client.js'));
example.setInvoke((channel, ...args) => atmos.invoke('service:example', channel, ...args));
await example.doTheWork(input);
```

A service that needs an interface, state or a background frame is an
ordinary service, and can ship its client as a separate library.

**Examples in Atmos**

| Extension | Kind | Notes |
|---|---|---|
| Charting, Currency, Fullscreen Viewer | Libraries | Imported into the frames that use them; free for sandboxed extensions to use too (below) |
| Market Data | Service with a library | `main.cjs` keeps the exchanges' connections, shared with extensions with full access only; `api.js` is its client |
| Finance's engine | Service inside a plugin | Lives in its boot frame (`frame-engine.js`), `expose()`s methods, emits changes |

`npm run test:permissions` audits every bundled library against these rules
(`auditLibrary()` in `scripts/extension-audit.cjs`); an exception would be
listed by file in `scripts/extension-permissions.test.cjs`, never granted by
a manifest (there are none).

### The shared libraries

Atmos's libraries (Charting, Currency, Fullscreen Viewer) are extensions of
their own, released apart from the shell (28 Oct 2026), each documented with
itself. Any extension may use one: declare `"invokes": ["service:<id>"]` and a
dependency on it with a version range, then, in the frame that needs it,
`const lib = await import(await atmos.library('service:<id>', '<file>'))`.

## 6. Main-process code (`main.cjs`)

**Extensions with full access only.** Use it only for what a frame can't do: files,
native integration, or privileged network work.

```js
module.exports = async context => {
  context.handle('read:value', async (_event, key) => readValue(key));
};
```

**Starting.** Atmos waits for the returned promise before it starts the
next extension, so register handlers and return; start slow work
(connections, scans) without awaiting it. An `activate()` that throws, or
hasn't finished after **10 seconds**, fails the extension for the session:
what it registered is withdrawn, whatever requires it is skipped ("Needs X,
which failed to start"), the rest of Atmos starts, and Settings → Extensions
lists it under Needs attention. It's tried again at the next start.
Unpackaged, `--activation-timeout=<ms>` changes the limit. Atmos never runs
a sandboxed extension's `main.cjs`.

**Reaching it.** The extension's frames use the SDK:

```js
const value = await atmos.invoke('plugin:example-plugin', 'read:value', 'key');
const unsubscribe = atmos.listen('plugin:example-plugin', 'changed', payload => render(payload));
```

Other extensions reach only the handlers and events it shares (`exports`,
section 7), and every call arrives stamped with the extension making it.

**Which frame called.** Every call comes through the Atmos page, so a
handler's `event.sender` is the page, whichever frame asked, and it outlives
them all. `event.callerFrame` is the frame: `{ id, isDestroyed() }`, and
`once('destroyed', fn)` / `removeListener` for when it goes (closed, or its
extension stopped). Keep what a frame started (a subscription, a stream)
with it, and end it there. `send(event.sender, …)` still delivers events;
they reach every frame listening, so say whose they are.

**The context** gives, each only when `extension.json` declares it:

| Member | Declared with |
|---|---|
| `id`, `kind`, `root` (its folder), its normalised `permissions` | — |
| The Electron objects Atmos hands out: `app`, `BrowserWindow`, `dialog`, `shell` (never `ipcMain` or `protocol`) | `permissions.electron` |
| `handle(name, handler)` and `send(webContents, name, ...args)`, for IPC scoped to the extension | `"ipc": true` |
| `provide(name)`: does nothing now, kept so packages from before SDK 1.0 load | `permissions.provides` |

Anything undeclared throws `… is not permitted to …; declare it in
extension.json "permissions"`. IPC names are validated, and handlers can't
overwrite another extension's.

`main.cjs` runs with full Node.js access, so these checks catch mistakes;
they don't contain hostile code. Keep privileged work in narrow handlers,
validate what frames send, and don't expose raw file or shell access when a
smaller operation will do.

## 7. Permissions and security

### The permissions block

Every extension lists what it uses:

```json
{
  "permissions": {
    "network":   ["api.example.com", "*.example.org"],
    "browser":   ["geolocation"],
    "invokes":   ["service:location", "service:example-service"],
    "node":      ["fs", "path"],
    "electron":  ["dialog", "shell"],
    "ipc":       true
  }
}
```

| Key | Meaning |
|---|---|
| `network` | Hosts it contacts: its frames (`fetch()`, WebSockets, images, media) and `atmos.fetch()`. Each entry is a public host name (`"api.example.com"`), `"*.example.com"` for its subdomains (not `example.com` itself), or `"*"` for any public host. No schemes, ports, paths, IP addresses or local names (`.localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`): a manifest with one is invalid |
| `browser` | `geolocation`, `clipboard-read`, `notifications`, `media` (camera and microphone), `display-capture`, `midi` (SDK 1.10: `atmos.midi`, what MIDI keyboards and controllers play, input only; the frame itself gets no Web MIDI), `wasm` (not a browser permission: lets its frames compile WebAssembly), and `webrtc` (nor is this: its frames keep `RTCPeerConnection`, which reaches any host, whatever `network` lists; without it they have none). Writing the clipboard (just after a click, a key or a menu's choice: section 4), fullscreen, capturing the mouse (`requestPointerLock()` just after a click in the frame, for a game's mouse look; Esc lets go), audio autoplay and saving a file the user names (`atmos.files.save`) need nothing |
| `invokes` | Other extensions it talks to, as `plugin:<id>` or `service:<id>`: the system service (`service:wallpaper`), Atmos's calls through services (`service:location`), libraries it imports, and whatever other extensions share with it. Declaring one isn't enough on its own: the other extension decides what it shares |
| `node` | Full access: modules `main.cjs` (and the `.cjs` files it loads) `require()`, including `electron` and npm packages |
| `electron` | Full access: Electron APIs used from the main process |
| `ipc` | Full access: `main.cjs` registers IPC handlers or sends events |
| `web` | Full access (Atmos 0.17): `true` to show web pages in its panel through `atmos.web` (section 4, "Extensions with full access only"), in a browsing session of its own. Atmos Browser is the one extension with it |
| `overlay` | SDK 1.12 (Atmos 1.1): `true` to show its effect (section 2) over your windows. Sandboxed extensions may ask; the person approves "Draw effects over your windows (it sees only where they are, never what’s in them, and never takes a click or a key)". Without it, the effect isn't shown |
| `provides` | Accepted so older packages load; means nothing now (section 10) |

`resources` (resource providers) and `opens` (files from Atmos Files) went
in SDK 1.19: a manifest that still declares either is invalid.

Omitted keys mean none; `"permissions": {}` is a valid declaration of no
special permissions. Unknown keys and malformed values make the block
invalid, and the extension doesn't load.

### Approval

An installed extension doesn't load until the user approves it in Settings →
Extensions, whoever made it. The prompt lists its permissions in plain words
("Connect to api.open-meteo.com", "Know your location, as set in Atmos",
"Show system notifications"), naming every host, says what it can use of
other extensions, and what the sandbox does and doesn't cover.

Until then nothing of it shows, so Atmos says it's waiting: a dot on the
Atmos button, at the left of the taskbar, turns the negative colour
("Extensions: Weather needs your approval" on hover), and Settings →
Extensions lists it under **Waiting for your approval**, where Review opens
its card. Approving a sandboxed extension loads
it at once, with nothing to restart: its panel and settings page appear
and its background frame starts, along with any that was approved earlier but
needed this one. (It waits for the next start when it can't load now: switched
off, or a dependency that isn't loading.) One with full access always waits for
the restart: its main-process code starts with Atmos.

Approval records a fingerprint of every file (the manifest included), the
permissions shown, its access and, if it's signed, the key. An update of it
loads without asking only if it's **signed with that key, and asks for no
permission and no access you didn't approve**. After any other change it stops
loading until it's approved again. What it now asks for beyond what was approved
is compared as data, so an added host shows by name, marked **new**, even when
the summary line reads the same. Approvals are kept in
`extension-approvals.json` in Atmos's user data.

A developer folder (`--dev-extension`) loads without approval: starting
Atmos with it is the consent, or, handed to an Atmos already open, saying
Load when it asks (or choosing Develop from a folder in Settings).
Everything else about it is as declared. One with full access only starts with
Atmos (`--dev-extension` at the start, or install it and let the folder stand in
for it): its main-process code can't start while Atmos runs.

#### Full access

An extension has full access if it has a `main.cjs`, is a library (its code runs
inside the frames of whatever imports it), or asks for `node`, `electron`, `ipc`,
`provides` or `web`. It isn't sandboxed: it can read and
change your files, run programs, and reach what Atmos and other extensions keep.
Its approval says so first and plainly. The manifest can't claim it or disclaim
it (`core/js/sdk/extension-access.mjs`), and an update that would gain it asks
again, whatever key signed it.

Settings lists every extension the same way, with its creator (`"publisher"`) and
Signed or Unsigned. A name is only a name, so a signature is what ties it to a
key; only Atmos's own keys may say the creator is Atmos.

### Sharing with other extensions (`exports`)

What an extension offers others is private until its manifest shares it:
the IPC handlers its `main.cjs` registers, the events it sends
(`context.send()` in `main.cjs`, `atmos.events.emit()` in frames), and the
methods its background frame `expose()`s.

```json
{
  "exports": {
    "ipc":     { "subscribe": "full", "read-tags": "all" },
    "events":  { "event": "full" },
    "methods": {
      "greet":   "all",
      "palette": { "with": "all", "description": "The sky's colours now, without your location" }
    }
  }
}
```

- `"full"` shares it with system and extensions with full access; `"all"` with
  sandboxed extensions too. (`"official"`, its old name, is still read.)
- **Atmos 0.16:** a name may instead be `{ "with": "full" | "all",
  "description": "…" }`: what it gives, in plain words (at most 200
  characters). Only Settings uses it; Atmos 0.15 refuses the block, so an
  extension that uses it needs `"engines": { "atmos": ">=0.16.0" }`.
- What isn't listed stays the extension's own: its own frames and
  `main.cjs` reach it as before.
- Another extension reaches a shared name only if it also declares the
  owner in `permissions.invokes`.
- A manifest with **no** `"exports"` block shares everything with system
  and extensions with full access that declare it, and nothing with sandboxed ones
  (so that packages from before 0.12 kept working). Add a block, even
  `{}`, to keep things private. Every bundled extension with a `main.cjs` or
  a background frame has one (`npm run test:permissions` checks it).
- Libraries' modules and the system services' calls aren't affected: a
  library runs with the consumer's own permissions.

Atmos checks sharing twice: the frame's bridge refuses anything not shared
with the caller's access, and every IPC call reaches the main process stamped
with the calling extension, where the handler runs only if it shares that
name with it. Share only handlers that are safe for any caller of that
access: one that reads any path, fetches any URL or returns a secret should
stay private, or go to extensions with full access only when they need it.

**What you share can pass on what you were allowed.** Sharing is checked
against the target's `exports`, not against what the caller could reach
itself: an extension that may read the location and shares a method with
`"all"` hands whatever that method returns to extensions the user never
allowed to know the location. So share with every extension only what's
safe for any of them, and say what it gives. Settings shows the user:

- on the extension's own card and in its approval prompt, **Shares with
  other extensions**: each name, with whom, and its description ("Any
  extension can call palette(): The sky's colours now, without your
  location");
- on a caller's card, what it may use of each extension it declares, with
  the same descriptions;
- a warning, on the card and in the prompt, when an extension can reach
  something sensitive (the location, the camera or microphone, the
  clipboard, the screen) and shares anything with every extension: "It can
  know your location, and shares palette() with any extension, so what it
  shares could pass that on."

### What is enforced

- **Frames.** No access to the Atmos page, other extensions or Electron;
  network limited to declared hosts by each frame's Content-Security-Policy;
  every SDK call checked against the manifest; only files really inside
  the extension's folder served.
- **`atmos.fetch()`.** Made by the main process under the rules in section
  4, against the permissions Atmos holds for the extension, never what a
  frame claims.
- **Browser permissions.** Each origin gets only what its extensions
  declare: the Atmos page, what the system services and libraries
  declare; each frame origin, what its extension declares (the origin shared
  by extensions with full access, what all of them declare). Everything else is denied.
- **Navigation.** The Atmos window's own page never leaves
  `atmos-app://local/`. Links and `window.open()` to `http(s)` and `mailto`,
  from it and from frames, open in the default browser, or an `http(s)`
  link in Atmos Browser instead while "Open links in Atmos Browser" is on
  (by default from Atmos 0.18): in front just after a click in Atmos,
  otherwise in a tab behind; other schemes are refused. Full-access frames'
  pop-ups go the same way (their sandbox allows them only so they reach
  this handler, which never opens a window). Sandboxed frames have no
  `allow-popups` at all: the SDK sends their link clicks and `window.open()`
  to Atmos (`links.open`), which opens one after a click or key in that
  frame and otherwise asks, Don't open being the default
  (`core/js/core/extension-links.cjs`). A frame navigates only within its origin and can't make
  a `<webview>`: the only ones in the window are Core's, for web pages (next
  item).
- **Web pages** (Atmos 0.17). Only Core's web layer, in the Atmos page,
  attaches a `<webview>`: in the browser's own sessions
  (`persist:atmos-browser`, and an in-memory one for private tabs), starting
  blank, with preferences Atmos fixes whatever the element asks (sandboxed,
  context-isolated, web security on, no Node, and no preload but Core's
  own: it gives `window.chrome` the members Chrome has, and asks Core, over
  two channels answered only for the page's own address, for the ad
  blocker's styles and scriptlets; the page's own scripts can't reach it). Those sessions
  have none of Atmos's schemes, storage or cookies. The main process applies
  the browser's policy (`core/js/core/web-policy.cjs`, unit-tested) to every
  page: `http(s)` and `about:blank` only, never Atmos's schemes, `file:`,
  `chrome:` or `devtools:`; other schemes (`mailto:`…) only after the user
  says yes; a new tab or window only just after a click in the page, one
  each, and a pop-up with an opener (a sign-in window) in a small window of
  its own, never fullscreen; camera, microphone, location, notifications and
  reading the clipboard only for sites the user allowed (a frame asks as
  the page it's in), everything else refused; no way past a certificate
  error, and no client certificate sent; safe download names, one download
  on its own per page and one per click, and only documents and media
  opened from Atmos. A site's icon is decoded in a sandboxed page of its own and
  drawn again by Core, so nothing a site sends is decoded in the
  extension's frames; a page in fullscreen is named over it ("Press Esc to
  exit"). Ads and trackers are blocked in the main process
  (`web-adblock.cjs`: uBlock Origin's lists, EasyList and EasyPrivacy in
  Ghostery's engine); the scriptlets it runs in pages ship with Atmos, and
  lists that aren't uBlock Origin's own can't use the ones that need trust.
  Without Chromium's sandbox (Atmos started with `--no-sandbox`, as the
  AppImage's launcher does where user namespaces are off) no page loads at
  all: every address is refused with "Atmos can't safely open web pages
  here: Chromium's sandbox isn't running" (the reason `atmos.web` events
  and rejections carry), tabs stay blank under Core's notice saying why, and
  links go to the system's browser. Extensions' frames are unaffected.
  Only an extension with full access declaring `"web"` drives pages, through
  `atmos.web`, and nothing in it loosens the policy.
- **Sharing.** Other extensions' handlers, events and methods only as far as
  they share them, checked again in the main process for IPC.
- **Approval.** Anything installed loads only once approved, and again after
  any change, unless it's an update signed with the key you approved and asks
  for nothing more (above).
- **Signatures.** One changed, added or removed file, or a broken signature,
  stops a signed extension loading.
- **Main-process code.** Only system and extensions with full access have any,
  and an approval says so. The context hands out only what's declared
  (section 6).
- **The Atmos page.** It holds the bridges and checks every SDK call, and
  runs only Atmos's own files: its Content-Security-Policy allows no inline
  script (only the import map, by its hash) and no `eval`, and it reaches
  only the hosts the system services declare. The window is sandboxed,
  developer tools open only from source or with `--devtools`, and the main
  process takes settings changes (approving, switching, installing) only
  from the page.
- **Bundled integrity.** A build that bundles extensions (none does now;
  see `scripts/after-pack.cjs`) writes `resources/extensions/integrity.json`
  with a hash of every bundled file, and Atmos doesn't load one whose files
  changed. From source there's no list, and bundled extensions show as
  unverified. The system services are part of Atmos's own files.

### What is audited, not enforced

`npm run test:permissions` scans every bundled extension's code with
`scripts/extension-audit.cjs` and fails when it uses a Node module, Electron
API, IPC, browser permission, network host or other
extension that its manifest doesn't declare, or declares one it no longer
uses. It skips folders Atmos never runs (tests, tools, companion apps,
`vendor/` for browser APIs) and any in `"auditExclude"`. To see what an
extension uses:

```bash
node scripts/extension-audit.cjs <folder>
```

A `require()` in `main.cjs` can't be blocked in-process, so for main-process
code the declarations are checked by this audit rather than enforced. In
frames, `network`, `browser` and `invokes` are enforced.

### Signed packages

An extension is installed as a `.atmos` package (a zip of its folder), signed
or not. A signed one's `signature.json` holds its kind, id, `version`,
`publisher` and the SHA-256 of every other file, signed with Ed25519
(`core/js/core/extension-signing.cjs`). Anyone can sign with a key of their own (below, "Publishing from GitHub"); the
package carries its public key. The keys in `core/trusted-keys.json` are Atmos's
own: they sign the index that says a new Atmos is available, and only a package
signed with one may say `"publisher": "atmos"`. They grant nothing else. Each
belongs to one publisher, and can be marked `"revoked"`.

```bash
npm run keys:create -- <file outside the repo>   # a new key, encrypted with a passphrase; added to core/trusted-keys.json
npm run keys:show -- <file>                       # its id, and whether Atmos trusts it
npm run pack:extensions -- --key <file>          # the released extensions → dist/packages/<id>-<version>.atmos
npm run pack:extensions -- --key <file> finance --out <dir>
```

`pack:extensions` copies what an installer would bundle (the filters in
`package.json` `build.extraResources`), signs the copy, checks it against
`core/trusted-keys.json` and zips it; `--from <folder>` packs another tree,
such as the export for the public repository. It writes each package's
kind, id, version, `engines`, dependencies, size and hash into a signed
`index.json`. `--key` defaults to `ATMOS_SIGNING_KEY`, and the passphrase is
asked for (or read from `ATMOS_SIGNING_PASSPHRASE`). It stops if the key
isn't one of Atmos's, if an extension has uncommitted changes (`--allow-dirty`),
or if one changed without a higher `version` than the Atmos's own source has
(`--previous <folder or url>` compares with another; `--same-version`
overrides). The key file stays outside the repository (the scripts refuse
one inside it). To replace a key, add the new one, mark the old one revoked
and ship an Atmos update; keep a backup of the key file.

A bundled extension is checked against `integrity.json` when the build has
one, and otherwise against its own `signature.json` if it has one.

### Installing, updating and removing (Settings → Extensions)

`core/js/core/extension-manager.cjs` installs packages from Atmos's source from
**sources**: a folder or `https://` address holding `index.json` and the
`.atmos` files it lists (what `pack:extensions` writes to `--out`). The index
is signed with one of Atmos's keys, so the host needn't be trusted. Sources are
Atmos's own in `core/extension-sources.json` (the public repository's
latest GitHub release), the packages a personal build carries ("Comes with
Atmos"), and ones added on the Extensions page (`extension-sources.json` in
user data). Unpackaged, `--extension-source=<folder or url>` (or
`ATMOS_EXTENSION_SOURCE`) adds one for the session.

- **Checking** reads the indexes only: soon after start, every 12 hours, or
  with Check for updates. Nothing downloads until Install or Update.
  Packages this Atmos can't run (`engines`, `apiVersion`) aren't offered.
  An index older than one already seen from the same source (its signed
  `generated` time, in `extension-index-seen.json`) is refused, so whoever
  controls a source can't bring back an old, genuinely signed index that
  hides updates; so is one with no `generated` time (`pack:extensions`
  always writes it). Publishing therefore always means a newer index; never
  mark an older release "latest" again.
- **"Atmos X is available."** The index also carries the Atmos version of
  the tree that was packed and its AppImage (`"core": { "version",
  "installers": [{ file, size, sha256, platform, arch }] }`). An installed
  Atmos (one that can write the AppImage it runs from) downloads the new
  AppImage from the same source, checks its size and hash against the
  signed index, and puts it in place when you quit or from "Restart to
  update" (`core/js/core/atmos-update.cjs`; "Update Atmos automatically"
  beside Atmos's version, at the foot of Settings' list of pages). Any
  other copy says a version is available, with a Download button that
  opens Atmos's own setting (`"download"` in
  `core/extension-sources.json`), never an address from the index.
- **Install / Update** downloads the package and any missing or too-old
  required dependency (never more bytes than the index's size), checks size
  and hash against the index, unpacks it safely, checks every file against
  its signature if it has one, and stages it (`extension-staging/`, recorded in
  `extension-pending.json`). Nothing running changes.
- **Remove** is for what's in the installed folder (a bundled extension is
  switched off instead; removing an update of one goes back to the bundled
  version). It asks every time whether to keep the extension's settings and
  data (the default) or delete them, and is refused while another extension
  requires it (unless a copy bundled with Atmos stays).
- **At the next start**, before anything is listed, pending changes apply:
  staged packages move into the installed folder, removed ones are deleted.
  The version an update replaced is kept in `extension-previous/` and loads
  instead if the new one can't; it's deleted once the new one has run a
  whole session. An update that loads but doesn't start (its
  `main.cjs` fails, Atmos stops while it starts, or one of its frames'
  entry file fails to load in its first session) runs the version before
  from the next start, and Settings says so; Update tries it again,
  keeping the version before.
  Deleting data removes the extension's state file, a `userData/<id>`
  folder, and its own origin's storage: the IndexedDB and localStorage its
  frames used (from Atmos 0.17; before, they stayed) and, for Atmos
  Browser, its browsing session and site settings. Data an extension
  with full access and no `"isolation"` keeps in the shared origin stays, since
  Atmos can't tell whose it is.
- The taskbar has no Extensions button: a dot on the Atmos button turns
  the negative colour, saying why on hover, when an update is available,
  a change waits for a restart, or an extension failed to load. The page
  opens from Settings, or `extensions` in the launcher.

For development and the end-to-end checks, an unpackaged Atmos also trusts
the keys in `--trusted-keys=<file>` (or `ATMOS_TRUSTED_KEYS`); a packaged one
trusts only its own list.

### Publishing from GitHub

An extension is published as a GitHub release of its own repository, and
installed, updated and removed from Settings → Extensions:

```bash
npm run pack                          # in your extension: dist/<id>-<version>.atmos and dist/index.json, unsigned
npm run pack -- --new-key ../my.pem   # the first time you sign: makes a key outside the folder, signs with it
npm run pack -- --key ../my.pem       # every version after
```

`pack.cjs` (in `.atmos-sdk/`, from `npm run new:extension`; MIT) zips the
folder without dot files, `node_modules`, `tests`, `package.json`,
`package-lock.json`, `jsconfig.json` and `dist`, and writes an `index.json`
naming the package's size and SHA-256. The id is `package.json`'s `"name"`
(or the folder's; `--id` to choose), `--kind service` packs a service. It
refuses `"publisher": "atmos"`. Attach both files to a
release; the latest release is the one Atmos reads.

- **Adding it.** `github.com/owner/repo`, `github:owner/repo` or any
  github.com address of the repository (case doesn't matter), on the
  sources page. Its card says
  how many packages it has; ids it can't use are listed
  there ("Not offered: …").
- **Before anything is staged**, the package is checked as the index says
  (size, SHA-256) and then refused if it could never be approved (no readable
  `extension.json` or permissions), if its author's signature doesn't match
  its files, if it says `"publisher": "atmos"` without one of Atmos's keys, or
  if it carries a dot file, `Thumbs.db`
  or `desktop.ini` (files neither a signature nor an approval covers). An
  id one of Atmos's own sources lists (or listed last time it was read), Atmos's
  own copy has, or Atmos ships with is never taken from a repository,
  whatever the kind, and neither is an id another installed extension has; the first install binds the
  id to its repository (`extension-community.json` in user data), and the
  same id from another repository is refused until it's removed.
- **After the restart** it waits for approval, like anything installed; its
  card says who made it, where it's from and **Signed** or **Unsigned**. An
  update asks again unless it's signed with the key you approved and asks for
  nothing more: signing is what spares your users the question.
- **Signing** is optional and grants nothing else. `signature.json` carries the
  public key (`"publicKey"`), so Atmos checks that the files are exactly
  what that key signed, shows the key's id, and says so when a version is
  signed with a different key than the one before it, or no longer signed
  ("the repository may have changed hands"); the key is remembered across
  unsigned versions. Sign every version with the
  same key, keep it out of the repository, and keep a copy: a lost key
  looks like a new author. `ATMOS_SIGNING_PASSPHRASE` encrypts a new key or
  reads an encrypted one.
- A package from Atmos's source with the same id replaces a repository's copy
  and frees the id. A repository's index needn't be signed.

Unpackaged, `--github-releases=<folder>` serves repositories' latest
releases from `<folder>/<owner>/<repo>/` (the end-to-end check uses it).

### Limits

- Frames contain an extension's access, not its resource use: a frame can
  still use a lot of CPU or memory, and what it shows inside its own panel
  is up to it (including a convincing form).
- `main.cjs` runs with full Node.js access; the context
  checks catch mistakes, not hostile code.
- Nothing stops someone who can write Atmos's own files (`core/`, including
  `trusted-keys.json`) in an installed copy. That needs a signed,
  asar-packed app with Electron's integrity fuses. Signed packages are only
  as trustworthy as the copy of Atmos checking them.

## 8. Tools: typings, tests, licensing

### Typings and the manifest schema

`.atmos-sdk/` in a new extension holds, from the Atmos it was made with:

- `atmos-sdk.d.ts`: types for the whole SDK, with the stable, experimental
  and the full-access parts marked. `jsconfig.json` points `atmos-sdk` at it,
  so an editor checks and completes calls.
- `extension.schema.json`: the manifest's schema (`"$schema"` in
  `extension.json`).
- `testing/`: the fake Atmos for tests.

They're copies of `core/js/sdk/` in the Atmos repository, all MIT. Refresh
them from a newer Atmos with `npm run new:extension -- <your folder>
--update-sdk`. Atmos never serves a dot-folder to a frame.

### Tests with a fake Atmos

`npm test` in the extension runs `node --import
./.atmos-sdk/testing/register.mjs --test`. The import makes `import atmos
from 'atmos-sdk'` give a fake that keeps everything in memory, has the SDK's
calls and refuses what Atmos would (an undeclared host, target, system
service or notification), with what Atmos gives: the same wallpaper
summary, the same errors.

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeAtmos } from '../.atmos-sdk/testing/fake-atmos.mjs';

test('shows the stars', async () => {
  const atmos = installFakeAtmos({
    permissions: { network: ['api.github.com'] },
    fetch: { 'https://api.github.com/repos/o/r': { json: { stargazers_count: 42 } } },
  });
  const { loadStars } = await import('../src/stars.js');   // imports 'atmos-sdk'
  assert.equal(await loadStars(), 42);
  assert.equal(atmos.fake.requests.length, 1);
});
```

`installFakeAtmos(options)` makes the fake the one `atmos-sdk` gives, and
returns it (`createFakeAtmos` only makes one). Its options:

| Option | |
|---|---|
| `extension`, `surface` | What `atmos.extension` and `atmos.surface` say |
| `permissions` | As in `extension.json`: `network`, `invokes`, `browser` |
| `state` | The saved state to start from |
| `fetch` | Answers for `atmos.fetch()`: `{ 'https://…': answer }` (or `'POST https://…'`), or `request => answer`. An answer is a `Response`, `{ status, headers, json \| text \| body }`, or an `Error` to throw |
| `location`, `appearance` | What `atmos.location` and `atmos.appearance` give |
| `wallpaper` | The wallpaper `atmos.wallpaper.get()` starts from (`{ thumbnail }`), or `null`. A `mode` (`'transparent'` too) or `opacity` given is taken and ignored, as Atmos does since SDK 1.7 |

`atmos.fake` lets a test see and steer what happens:

| | |
|---|---|
| `state`, `emitted`, `requests`, `menus`, `notifications`, `clipboard`, `panelShown`, `exposed`, `glass` | What the code did |
| `wallpaper` | The last image `atmos.wallpaper.set()` was given (`null` after `restore()`) |
| `setState(next)`, `emit(name, payload)`, `setLocation(next)`, `setWallpaper(summary)`, `send(target, channel, ...args)` | Changes from outside, as another frame, the user or a `main.cjs` would make them |
| `chooseFromMenu(choice)` | What the next `contextMenu.open()` picks (an id, `{ id, value }`, or `null`); its `run` is called, and may write the clipboard |
| `click({ answer })` | A click or key in the frame: `files.save()` may open its dialog (`answer`, the name chosen, or `null` for Cancel), and the clipboard be written, for five seconds |
| `handle(target, channel, fn)`, `exposeFor(target, methods)` | Stand-ins for another extension's `invoke()` handlers and `call()` methods |
| `unload()` | The frame goes: `atmos.lifecycle` cleanups run and its signal aborts |

The fake is checked against Atmos itself: one script of SDK calls
(`scripts/sdk-contract/contract.js` in the Atmos repository) runs against
the fake in Atmos's unit tests and against a real Atmos in its end-to-end
checks, and both must give the same report. A difference between them is
a bug in Atmos, not in your extension.

### Licensing your extension

Atmos is licensed under the GPLv3 with the Atmos Extension Exception
(`LICENSE-EXCEPTION.md`). An extension that is your own code and works with
Atmos only through the extension interface (the SDK, `extension.json`, and
the plugins and services it reaches through the SDK) can be licensed however
you like, including closed and paid. The SDK itself (`core/js/sdk/`,
including the typings, schema and test kit) is MIT, so copying or bundling
it is fine. What stays under the GPLv3: Atmos and modified versions of it,
code copied from Atmos (other than the SDK and documentation examples), and
an extension that reaches into Atmos's internal modules instead of the SDK.

## 9. Checklist

Before sharing an extension:

1. One stable id (lowercase letters, numbers, hyphens), which is also its
   folder's name.
2. An `extension.json` with `apiVersion: 4`, `engines.atmos`, `version`,
   `permissions` and, for anything it offers others, `exports` (with a
   `description` for each name shared with every extension).
3. Entry files at the root (or listed in `contributes`), each importing
   `atmos-sdk`; nothing imports Atmos's own modules.
4. State in `atmos.state` (small, JSON, shared by its frames); larger data
   in its origin's IndexedDB.
5. Long-lived work (a socket, a player, a poller) in `boot.js`; panels and
   settings pages as views that can be made again at any time.
6. What a view gives something that outlives it cleaned up with
   `atmos.lifecycle`.
7. Its own look, headers and controls inside its own surfaces; the shell is
   Atmos's. A settings page can use Atmos's own rows (`/__atmos/ui.css`).
8. Every permission it uses declared, and nothing it doesn't. For a bundled
   extension, `npm run test:permissions` checks it.
9. `npm test` passing, and tried in every layout (full, tile, window), after
   a restart, and with its optional dependencies switched off.
10. Extensions with full access: privileged work behind narrow `main.cjs` handlers
    that check their arguments, shared only when they must be.

## 10. Compatibility

**SDK 1.12 (Atmos 1.1).** Only an addition; an SDK 1.11 extension runs
unchanged.

- The `effect` surface (`effect.js`, or `"effect"` in `contributes`;
  section 2) with `"permissions": { "overlay": true }`: a frame the size of
  the screen over your windows, in Atmos's Linux session, and
  `atmos.surface.onWindows` and `atmos.surface.setWindowArt` (section 4). An older Atmos doesn't know
  `"overlay"` and finds the manifest invalid: list `"overlay.effect": 1` in
  `requires` too, for a clear message.

**SDK 1.11 (Atmos 0.25).** Nothing added; an SDK 1.10 extension runs
unchanged, unless it writes the clipboard when nobody just used it.

- `atmos.clipboard.writeText()` and `writeImage()` (section 4) write only
  within five seconds of a click or key in the frame, or of a choice in its
  own Atmos menu, and never from a background frame (`boot.js`). Before,
  Atmos wrote it for any frame at any time, so an extension could replace
  what you'd just copied; clipboard history kept every write too. Now
  anything else rejects with a `NotAllowedError` and writes nothing. Copy
  from a click handler or a menu row's `run`, as Atmos's own extensions do,
  not from a timer, a reply that comes later or a command run in the
  background. A frame may still use `navigator.clipboard` itself, as
  Chromium allows (the frame with the keyboard, just after a click there).
- The test kit's fake does the same: `atmos.fake.click()` or
  `atmos.fake.chooseFromMenu()` first.

**SDK 1.10 (Atmos 0.25).** Only an addition; an SDK 1.9 extension runs
unchanged.

- `atmos.files.save()` (section 4): a file the user names, after a click.
  List `"files.save": 1` in `requires`, so an older Atmos says the
  extension needs a newer one rather than failing when it saves.
- `atmos.midi` with `"midi"` in `"permissions.browser"`: an older Atmos
  doesn't know the permission and finds the manifest invalid; list
  `"midi.input": 1` in `requires` too, for a clear message.

**SDK 1.9 (Atmos 0.25).** Only an addition; an SDK 1.8 extension runs
unchanged. (What it added went again in SDK 1.19, unreleased.)

- `atmos.files.onOpen(handler)` with `"permissions": { "opens": [...] }`
  (section 4): files opened in Atmos Files, for extensions with full access. List
  `"files.open": 1` in `requires`: an older Atmos doesn't know `"opens"`,
  and keeps the previous version of the extension instead (Audio Player
  1.4.0 does).

**SDK 1.8 (Atmos 0.25).** Only an addition; an SDK 1.7 extension runs
unchanged.

- `atmos.shortcuts.list(group?)` (section 4): Atmos's keyboard shortcuts,
  to show. On an older Atmos it isn't there: check for it
  (`atmos.shortcuts?.list?.('browser') ?? []`) rather than raising
  `engines.atmos`, as Atmos Browser does for its new tab's shortcuts card.
- Settings → Browser is gone: Atmos Browser (1.4.0) draws its settings on
  its new tab. A settings contribution of any extension shows on Settings →
  Appearance, an older Atmos Browser's too.

**SDK 1.7 (Atmos 0.24).** Nothing added; an SDK 1.6 extension runs
unchanged. The Atmos window is always opaque now: the see-through window
(Settings → Appearance → Wallpaper's See-through mode, its opacity and the
Transparent Window switch) is gone, on every platform.

- `atmos.wallpaper.get()` and `onChange()`'s `mode` and `opacity` are
  deprecated: still there, always `'wallpaper'` and `100`. An extension
  that looked for `mode: 'transparent'` with `opacity: 0` to tell there was
  no wallpaper reads `thumbnail: null` instead.
- The test kit's fake (`createFakeAtmos({ wallpaper })`,
  `fake.setWallpaper()`) still takes a `mode` of `'transparent'` and an
  `opacity`, and reports what Atmos does.

**SDK 1.4 (Atmos 0.21).** Only additions; an SDK 1.3 extension runs
unchanged, but for one move: Location is a service now,
no longer part of Atmos. `atmos.location` works as
before once it's installed, and `get()` is `null` until it is. An
extension that reads it lists it as a dependency (`"location": "^1.0.0"`)
so it comes along at install. One written before, with only
`"invokes": ["service:location"]`, still brings it: Atmos's update check
installs Location once for an installed extension that invokes it (unless
you removed Location), applied at the next restart. Its Settings section
and Detect are where they were (Appearance), and the location set before
moves to it the first time it starts. Without a reader, nothing installs
it; the location set before waits until it's installed.

- A recommended optional dependency comes with the update that first
  recommends it, as it does with a first install; never one the user
  removed or cancelled, whichever extension recommends it (installing it by
  hand undoes that). What Atmos Browser (built in) recommends comes with
  the first start's choice, or after the Atmos update that first
  recommends it (not after "Just Atmos Browser").
- `atmos.web.media` and the `media` event (extensions with full access): what plays
  in a page, and its controls.

**SDK 1.3 (Atmos 0.20).** Only additions; an SDK 1.2 extension runs
unchanged.

- Atmos's command bar (Alt+\\), and `"commands"` in the manifest with
  `atmos.commands` (`handle`, `bar`, `field`, `open`, `refresh`) for an extension's
  own `rev/` commands (section 4, "Commands in Atmos's bar"). An extension
  that uses them needs `"engines": { "atmos": ">=0.20.0" }`.
- `ui.css`'s `.atmos-bar`: a panel's bottom bar as Atmos draws its own.
- Matrix Chat's `rev/` commands moved onto Atmos's bar; Audio Player has
  `rev/play`, `rev/next`, `rev/previous`, `rev/song` and `rev/album`.

**Atmos 0.18 (SDK 1.2, unchanged).** Atmos Browser is built in, and
Atmos opens on it.

- A panel's `"default": true` is a request now: the built-in browser comes
  first, and of two extensions asking, the first keeps it and the other is
  logged (before, the second threw and its panel was lost).
- Links Atmos and its extensions send out open in Atmos Browser by default
  ("Open links in Atmos Browser"), in the system browser when it's off or
  the browser is switched off. Nothing changes for an extension: a link or
  `window.open()` is handed to Atmos as before.

**SDK 1.2 (Atmos 0.17).** Only additions; an SDK 1.1 extension runs
unchanged.

- `atmos.web` and the `"web"` permission, for extensions with full access: web
  pages in a panel (Atmos Browser), with its ad and tracker blocker
  (`shield`, `blocked`, `adblock`, the `blockAds` option).
- Removing an extension with its data deletes its frames' IndexedDB and
  localStorage too (they used to stay behind).

**SDK 1.1 (Atmos 0.16).** Only additions; an SDK 1.0 extension runs
unchanged.

- `atmos.audio.load(…, { loop: true })`, and `id` and `loop` in the audio
  state (`source` stays, with the same label).
- `atmos.wallpaper.restore()` and `canRestore`: Atmos keeps the wallpaper
  an extension replaced.
- Exports with a `description` (`{ "with", "description" }`), shown in
  Settings.
- `/__atmos/ui.css`: Atmos's Settings rows and controls for frames.
- Widgets and settings pages are sized to their content even with a
  `height: 100%` reset (0 px before), and warn in their console when they
  measure 0 px.
- A panel key two panels ask for goes to one (full access first, then start
  order); Settings → Panels lists the keys.
- A sandboxed extension approved while Atmos runs loads at once, and one
  waiting for approval shows in the footer and on Settings → Extensions.
- The test kit refuses undeclared audio and wallpaper calls, reports the
  audio state Atmos reports, and lets a test drive playback
  (`atmos.fake.audio`).

**SDK 1.0 (Atmos 0.15).**

- New: `atmos.fetch()`, `atmos.location`, `atmos.lifecycle`, `engines.atmos`,
  `apiVersion: 4`, `extension.version`, developer folders, the typings,
  schema and test kit, and the extension template.
- `SDK_VERSION` is now the string `'1.0.0'` (it was the number `3`).
- `permissions.network` entries must be public host names (section 7). Any
  other string used to be accepted.
- Drawers and boot keys are for full access only now, as were `background()` and
  `atmos.legacy.*`. A sandboxed drawer panel becomes an ordinary panel.
- `supersedesServices` counts only from plugins with full access.
- Removed, since nothing used them:
  - file drops (`"fileDrops"`, `atmos.surface.onFileDrag` and
    `onFileDrop`);
  - sharing resource providers with other extensions (`exports.resources`);
    an extension's providers serve its own frames only;
  - main-process capabilities: `"uses"` is no longer a permission (a
    manifest with it is invalid) and `context.use()` is gone; `"provides"`
    and `context.provide()` are still accepted and do nothing, so older
    packages load;
  - eight capabilities no manifest required: `panel.explicit-default`,
    `panel.pass-through`, `panel.surface-presentation`,
    `appearance.semantic-colors`, `sidebar.resizable-sections`,
    `extensions.after`, `extensions.tiers`, `extensions.permissions`;
  - the `ATMOS_EXTENSIONS_ROOT` and `ATMOS_SEED_PACKAGES` variables (the
    `--extensions-root` and `--seed-packages` flags remain, unpackaged
    only).

**Older manifests.** `requires` lists capabilities with minimum versions
(an array of names means version 1). Atmos doesn't load an extension that
needs one it lacks, and Settings says why. The capabilities Atmos still
has, so older manifests keep loading: `extensions.manifest`,
`events.namespaced`, `lifecycle.context`, `renderer.capabilities`,
`surface.workspace`, `context-menu.contributions`, `state.namespaced`,
`settings.appearance-contributions` and `extensions.frames` (level 3). The
list is in `core/js/core/capabilities.js`, with a copy for the main process
in `core/js/core/extension-host.cjs`. Before SDK 1.0, `extensions.frames`
was the SDK's level: 2 brought `listen`, `readLocalStorage` and panel
shortcuts; 3 (Atmos 0.8.3) brought header menus, `readState`, IndexedDB
`keys`, `legacyId`, `shortcutToggles`, menu ticks, selects, controls and
icons, notifications, wallpaper, audio, drawers, boot keys, `"resizable"`,
`"showIn"`, `"glass"`, button rows, `contextMenu.close`, the clipboard,
`deleteIndexedDB` and `background()`. New extensions use `engines` instead.

**Atmos 0.12 removed the page runtime.** Until then an extension could run
inside the Atmos page, import Atmos's modules (`atmos-core/…`) and register
with its registries (`registerPanelPlugin`, `registerSection`,
`registerStateNamespace`…) from `panel.js`, `sidebar.js`, `settings.js`,
`persist.js` and `boot.js`. Now every extension runs in frames, whatever
`runtime` says, and one written for the page API fails in its frame (rewrite
it on the SDK). `atmos-plugin://` and `atmos-service://` are gone, and the
system services, the only code left in the page, are part of Atmos
(`core/system`). Keep `"runtime": "frame"` in a manifest while Atmos 0.11 or
older might install it: those versions ran extensions with full access without it
in the page.

**Sharing.** An extension with no `"exports"` block (every package from
before 0.12) shares everything with extensions with full access and nothing with
sandboxed ones (section 7).

**Storage.**
- `atmos.state` lived in the Atmos page's one saved blob until 0.12. The
  first time an extension's state is used under 0.12 or later it is copied
  into the extension's own file, and the blob's copy is forgotten at a later
  start.
- A package from Atmos's source from before 0.12 has no `"isolation"`, so it runs in
  the shared origin, with its data, until it's updated to a version that
  moves out (section 4, "Extensions with full access only").
- The `atmos.legacy.*` calls remain for extensions still carrying data over
  from the page, and will be removed in a later version.
