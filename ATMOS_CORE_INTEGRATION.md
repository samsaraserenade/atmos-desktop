# Atmos plugin guide

How to build a plugin for Atmos.

A plugin is a folder with a `plugin.json` and some JavaScript. It can
have:

- An app window, on the taskbar and in Alt+Tab
- Background work that lasts the session
- Commands in the launcher
- A settings window
- Something it does for other plugins

Each part runs in a sandboxed frame and talks to Atmos through one import,
the **Atmos SDK**. If you've made a web page, you know most of this already.

1. [Start here](#1-start-here)
2. [How a plugin works](#2-how-a-plugin-works)
3. [The manifest](#3-the-manifest)
4. [The Atmos SDK](#4-the-atmos-sdk)
5. [Plugins for other plugins](#5-plugins-for-other-plugins)
6. [Main-process code](#6-main-process-code)
7. [Permissions and security](#7-permissions-and-security)
8. [Tools](#8-tools)
9. [Checklist](#9-checklist)
10. [Compatibility](#10-compatibility)

Most plugins only need 1 to 4.

## 1. Start here

**Step 1:** Make one from the template:

```sh
git clone --depth 1 https://github.com/samsaraserenade/atmos-desktop
cd atmos-desktop
npm run new:plugin -- ../weather --name "Weather" --publisher you
```

The folder's name is the plugin's id: lowercase letters, numbers and
hyphens. It needs git and Node 22 or later, and nothing else. You get a panel with a counter, tests, and typings for your editor.

**Step 2:** Run it. In Settings → Plugins → Sources, choose **Develop from
a folder** and pick yours.

It reloads every time you save. Adding or removing a surface (a new
`boot.js`, say) needs a restart.

Atmos forgets the folder when it restarts, so pick it again then.

It takes sandboxed plugins only. For one with [full access](#6-main-process-code)
(a `main.cjs`, say), start Atmos from its source as below.

From Atmos's source (run `npm install` there first), this does the same, and F12 opens the developer tools:

```sh
npm start -- --dev-plugin="/path/to/weather" --devtools
```

If you already have an installed copy with
the same id, remove it first.

**Step 3:** Test it:

```sh
cd weather
npm test
```

**Step 4:** Share it. Raise `"version"`, then:

```sh
npm run pack
```

Attach everything in `dist/` to a GitHub release. Anyone can add
`github.com/you/repo` in Settings → Plugins → Sources and install it.
[Publishing](#publishing) has the details.

### The smallest plugin

Two files. `plugin.json`:

```json
{
  "apiVersion": 4,
  "engines": { "atmos": ">=2.0.0" },
  "version": "0.1.0",
  "publisher": "you",
  "displayName": "Hello",
  "permissions": {}
}
```

`panel.js`:

```js
import atmos from 'atmos-sdk';

const saved = await atmos.state.get();
const visits = (saved.visits ?? 0) + 1;
await atmos.state.update({ visits });
document.body.textContent = `Hello, visit ${visits}`;
```

## 2. How a plugin works

### Files and surfaces

Atmos makes a frame for each of these files, if it's there:

| File | What it is |
|---|---|
| `panel.js` | The app, in a window |
| `settings.js` | Its settings, opened from its card in Settings → Plugins |
| `boot.js` | Hidden, running for the whole session |
| `main.cjs` | Main-process code. Full access only ([section 6](#6-main-process-code)) |

A panel or settings frame exists only while it's showing. Close it and it's
gone; open it and it's a new one. Anything that has to keep going (a socket, a
player, a timer) belongs in `boot.js`.

A panel's frame fills its window. A settings frame is as tall as its `<body>`,
so don't give that `height: 100%` or position its content absolutely.

### When it's out of sight

A panel that has been hidden or minimised for 3 minutes with nothing going on
is closed to save memory, and starts again when it's shown (SDK 1.29). Save
what should still be there with `atmos.state`. It stays while it plays sound,
and while you say so: `atmos.surface.setBusy('unsaved', true)`, then `false`.

`boot.js` runs all the time. If yours only answers commands, calls, keys and
news from your other frames, let it sleep too: `"boot": { "sleeps": true }`.
It starts again for those, but its own timers stop while it sleeps.

Better still, don't start until something asks (SDK 1.31):
`"boot": { "starts": "when-asked" }`. It's started for a command, a call, a key
or its slot on the taskbar, sleeps again after 3 quiet minutes, and costs
nothing until then. While its slot is on the taskbar it keeps running.

### What a frame loads

Frames load ES modules, stylesheets, fonts and images from your own folder.
Relative imports and `new URL('./x.css', import.meta.url)` work as on the web.

- Network requests reach only the hosts you declare.
- Scripts come only from your plugin and the libraries it declares. No CDNs.
- WebAssembly and WebRTC each need declaring.
- Folders called `data`, `tests`, `backups` or `_to_delete`, and anything
  starting with `.`, are never served.

The document itself isn't in your folder, so `<link href="./x.css">` won't
find your file. Use `new URL('./x.css', import.meta.url)`.

### What Atmos does for you

- **Windows:** the title bar, moving, resizing, snapping and tabs.
- **Theme:** colours, fonts, blur and opacity arrive as CSS variables and
  follow the user's settings: `--ink-rgb`, `--surface-rgb`,
  `--app-font-family`, `--color-positive`, `--color-negative`.
- **Settings:** installing, updating, removing, turning on and off.

What's inside the frame is yours. Give your app its own look.

### What a frame can't do

- See Atmos, other plugins, or the user's files.
- Reach a host it didn't declare.
- Use `alert`, `confirm` or `prompt`, open windows, or embed other pages.
- Listen for keys pressed outside it.

Links open in the user's browser. Open them from a click: from a timer or in
the background, Atmos asks the user first.

Atmos keeps one key for itself everywhere: Alt+\. Your code
sees every other key first, and shortcuts you don't handle
(`preventDefault()`) go on to Atmos.

## 3. The manifest

```json
{
  "$schema": "./.atmos-sdk/plugin.schema.json",
  "apiVersion": 4,
  "engines": { "atmos": ">=2.0.0" },
  "version": "1.0.0",
  "publisher": "you",
  "displayName": "Weather",
  "description": "Today's weather.",
  "contributes": {
    "panel": { "label": "Weather", "icon": "icon.svg" }
  },
  "permissions": {
    "network": ["api.open-meteo.com"]
  }
}
```

`"$schema"` gives you completion and checking in your editor.

| Key | Meaning |
|---|---|
| `apiVersion` | Always `4` |
| `engines` | The Atmos versions it runs on. Use the oldest one you've tested, and no older than the calls you use ([section 10](#10-compatibility)) |
| `version` | `MAJOR.MINOR.PATCH` |
| `publisher` | Who made it. Needed to package it |
| `displayName`, `description` | Its name, and one line about it |
| `contributes` | Its surfaces and commands (below) |
| `permissions` | Everything it uses ([section 7](#7-permissions-and-security)) |
| `dependencies` | Other plugins it needs (below) |
| `exports` | What it shares with other plugins ([section 7](#sharing-with-other-plugins)) |
| `banner`, `icon`, `screenshots`, `about`, `links` | Its store page (below) |

### Surfaces

Leave `contributes` out and Atmos uses the files it finds. Put it in, and only
what you list is created, so list everything:

```json
"contributes": {
  "panel":    { "label": "Weather", "icon": "icon.svg", "glass": true },
  "settings": { "label": "Weather" },
  "boot":     {}
}
```

Each takes a `label`, an `icon` and an `entry` (if the file has another name).
`"glass": true` gives a panel Atmos's frosted glass. Icons are drawn in the
text colour, so use a single-colour SVG.

### Dependencies

```json
"dependencies": {
  "tides": "^1.0.0",
  "charts": { "version": "^0.4.0", "optional": true }
}
```

The name is the plugin's id. Ranges work as in npm. Anything you list in `permissions.invokes` should be here too.

Required ones are installed with yours, and yours won't load without them.
Optional ones are offered. Add `"recommended": true` to an optional one to
install it the first time.

### Store page

All optional, shown before anyone installs it:

- `banner`: 3:1, up to 1 MB
- `icon`: up to 256 KB
- `screenshots`: up to four, 2 MB each
- `about`: up to 4,000 characters, a blank line between paragraphs
- `links`: `website`, `source`, `docs`, `support`, `x`, `discord`

## 4. The Atmos SDK

```js
import atmos from 'atmos-sdk';
```

Every call is asynchronous unless it says otherwise. If your manifest doesn't
allow one, it rejects with an `AtmosPermissionError` that names what to
declare.

This is the short version. The typings in `.atmos-sdk/atmos-sdk.d.ts` have
every option and limit, and your editor shows them as you type.

### This frame

| Call | What it gives |
|---|---|
| `atmos.plugin` | `{ id, kind, access, version }` |
| `atmos.surface` | `{ type, id, presentation }`. `type` is `'panel'`, `'settings'`, `'boot'` or `'popup'` |
| `atmos.panel.show()` | Brings your panel to the front |

### State and events

| Call | What it does |
|---|---|
| `atmos.state.get()` | Your saved state, `{}` at first |
| `atmos.state.update(patch)` | Merges top-level keys and saves |
| `atmos.state.set(value)` | Replaces all of it |
| `atmos.state.onChange(fn)` | Another of your frames changed it |
| `atmos.events.emit(name, payload)` / `on(name, fn)` | Messages between your frames |

State is JSON, up to 1 MB, and shared by all your frames. For more, use
IndexedDB: your plugin has an origin of its own, so nobody else can touch
it.

Give each setting its own top-level key. Two frames changing different keys
then never undo each other.

### Network

| Call | What it does |
|---|---|
| `fetch()`, WebSockets | As on the web, to the hosts you declare |
| `atmos.fetch(url, init)` | Same, made by Atmos: for APIs that send no CORS headers |

`atmos.fetch()` is `https://` only, never to a local address, and sends no
cookies. Limits: 30 seconds, 5 MB up, 10 MB down, six at once.

### Appearance

Your frame is themed already. For drawing on a canvas:

| Call | What it does |
|---|---|
| `atmos.appearance.get()` / `onChange(fn)` | `{ theme, colorScheme, vars, font }` |
| `atmos.surface.trackGlass()` | Frosted glass under every element marked `data-atmos-glass="panel"`. Needs `"glass": true`. Leave those elements see-through |

To make a settings page look like Atmos's own:

```css
@import url("/__atmos/ui.css");
```

Or, with no stylesheet of your own, from the script that builds the page:

```js
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/__atmos/ui.css' }));
```

```html
<section class="atmos-section">
  <div class="atmos-row">
    <span class="atmos-label">Stars <small>Shown over the sky</small></span>
    <span class="atmos-control"><input type="checkbox" class="atmos-switch" aria-label="Stars"></span>
  </div>
</section>
```

It has `atmos-section`, `atmos-heading`, `atmos-row`, `atmos-label`,
`atmos-control`, `atmos-switch`, `atmos-slider` (with `atmos-range` and an
`<output>`), `atmos-select`, `atmos-input`, `atmos-button`,
`atmos-segmented`, `atmos-status`, `atmos-details` and `atmos-bar`.

For tabs you can drag like Atmos's (Atmos 2.0.14):

```js
import { tabDrag } from '/__atmos/tab-drag.js';

const drag = tabDrag(strip, {
  items: '.my-tab',
  ignore: '.my-tab-close',
  key: el => el.dataset.id,
  onDrop(el, from, to) { /* save the order, draw the strip again */ },
});
// Don't redraw the strip while drag.dragging is true.
```

Give the tabs a `transform` transition while the strip has `is-dragging`.

### Menus

```js
document.addEventListener('contextmenu', event => {
  event.preventDefault();
  atmos.contextMenu.open(event.clientX, event.clientY, [
    { id: 'refresh', label: 'Refresh', run: () => load() },
    { type: 'separator' },
    { type: 'toggle', id: 'stars', label: 'Stars', checked: true, run: on => setStars(on) },
  ]);
});
```

Atmos draws the menu. Besides rows there are `toggle`, `range`, `number`,
`text`, `select`, `colors`, `buttons`, `heading`, `meta` and `separator`. A
row can have an `icon`, a tick (`checked`), a danger colour
(`tone: 'danger'`), or need a press and hold (`hold: true`). 50 rows at most.

### Commands in the launcher

Declare them in `plugin.json`, 30 at most:

```json
"contributes": {
  "commands": [
    { "name": "go", "about": "Open one of your rooms", "args": "room or person", "takesArgs": true, "suggests": true },
    { "name": "mute", "about": "Mute this room" }
  ]
}
```

People find them inside your app: they type its name and a space, then see
your commands (`chat go general`). A command with your app's own name needs no
second word (`weather paris`).

The launcher lists a command by its `about`, so write that as you'd want to
read it. `aliases` gives it up to three other names.

Then handle them:

```js
atmos.commands.handle('go', async ({ args, value }) => {
  await openRoom(value);
  await atmos.panel.show();
  return { done: 'Opened.' };
}, {
  suggest: ({ args }) => rooms
    .filter(room => room.name.includes(args))
    .map(room => ({ title: room.name, sub: room.topic, value: room.id, complete: room.name })),
});
```

- Handle them in `boot.js` if they should work when your panel is closed.
- Return nothing to close the launcher, `{ done }` to say what happened, or
  throw to show an error.
- Mark a suggestion that destroys something with `danger: true`.
- Show your panel only if there's something to look at. Pausing a song isn't.

Commands can also be typed inside your own app:

| Call | What it does |
|---|---|
| `atmos.commands.bar(element)` | The launcher opens over your panel's bottom bar |
| `atmos.commands.field(input)` | A text field of yours also takes commands, with `rev/` in front |
| `atmos.commands.open(text)` | Opens the bar with text in it |
| `atmos.commands.refresh()` | Your suggestions changed: the bar asks again |

### A slot on the taskbar

A few words by the clock, SDK 1.26. Declare it in `plugin.json`:

```json
"contributes": {
  "boot": true,
  "taskbar": { "label": "Weather", "icon": "icon.svg" }
}
```

Then say what it shows, from `boot.js` so it's there with your panel closed:

```js
atmos.taskbar.set({ text: '4°', sub: 'Rain', title: 'Rain until six' });
```

- If a slot is all your plugin is (no panel, no commands), it's on the taskbar
  once it's approved, and its switch in Settings → Plugins takes it off and
  brings it back at once. If it has a panel too, its page there has "Show on the
  taskbar", off until the user turns it on. They drag slots into the order they like.
- Atmos draws it: `text` (32 characters), a smaller `sub` under it (32), and
  `title` for the tooltip. Without `sub`, the text is larger. `dim: true` draws it fainter. `set(null)` shows nothing.
- `image` (SDK 1.27) is a small square picture right of the text: a data: URL of a
  png, jpeg or webp, 96 KB at most.
- A click opens its popup, else your panel. With neither, it does nothing. To
  take the click yourself (SDK 1.27), declare `"click": true` and say what it does
  in boot.js: `atmos.taskbar.onClick(() => { … })`. The click is all yours then: a
  popup declared beside it never opens. A right click is always yours:
  `atmos.taskbar.onRightClick(fn)` (SDK 1.30).
- `tone: 'up'` or `'down'` (SDK 1.30) colours `sub` as a gain or a loss.
- `whenCaptured` (SDK 1.30) is what it shows instead in Atmos's screenshots and
  recordings, or `null` for nothing: `{ text: '$1,240', whenCaptured: { text: '+2%' } }`.
  Atmos swaps it itself. Your popup closes for them too; one opened while recording
  has `atmos.surface.captured` true. Another program's recording or screen share
  isn't covered.
- The clock is a plugin like yours (`plugins/clock`), so one of your own can
  replace it:

```js
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true });
const tick = () => atmos.taskbar.set({ text: time.format(new Date()) });
tick();
setInterval(tick, 1000);
```

The same words again cost nothing. A background frame's timers run about once
a second, and the taskbar takes four changes a second at most.

**A popup** (SDK 1.27) is a small panel above the slot: a script of yours, in a
page made as it opens and gone as it closes.

```json
"taskbar": { "label": "Weather", "popup": "popup.js", "popupWidth": 340 }
```

Draw in `document.body`. It's as tall as what you draw (660 px at most), and
Atmos draws the glass behind it. Esc or a click elsewhere closes it.

### What's playing

`"permissions": { "nowPlaying": true }` (SDK 1.27) lets you see what's playing in
any app that shares it (Spotify, VLC, a page in a browser, Atmos's own), and
control it. `plugins/now-playing` is made with this.

```js
atmos.nowPlaying.onChange(players => {
  const song = players[0]; // the one playing first
  atmos.taskbar.set(song ? { text: song.title, sub: song.artist } : null);
});
await atmos.nowPlaying.control(song.id, 'toggle'); // next, previous, or 'seek' with a second
```

`song.can` says which controls work now. `song.position` is as it was at
`song.at`, so add the time since while it plays. `cover` is a small picture, or null.

### Files

A frame can't see the user's files. The user gives them to you, always just
after a click or key:

| Call | What it does | Needs |
|---|---|---|
| `atmos.files.save({ name, type, data })` | A save dialog. Resolves `{ name }`, or `null` if they cancelled | Nothing |
| `atmos.files.save({ name, type })` | Asks first, and gives you `write(data)` for within ten minutes. For a song that takes a while to render | Nothing |
| `atmos.files.open({ types })` | An open dialog: `{ name, type, bytes }`, 100 MB at most | Nothing |
| `atmos.folders.pick()` | A folder you keep access to, until `forget(path)` | `"folders": "read"` or `"write"` |
| `atmos.folders.list()`, `walk(path)`, `read(path)`, `stat(path)`, `reveal(path)` | What's in it. Hidden files are never included | `"folders"` |
| `atmos.folders.write(path, data)` | A file written whole, 1 GB at most | `"folders": "write"` |

### The rest of the desktop

| Call | What it does | Needs |
|---|---|---|
| `atmos.location.get()` / `onChange(fn)` | The location set in the Location plugin, or `null`. It isn't in Atmos's own source yet, so don't require it | `plugin:location` in `invokes`, and in `dependencies` as optional |
| `atmos.wallpaper.set(blob)` / `get()` / `onChange(fn)` | The wallpaper | `plugin:wallpaper` in `invokes` |
| `atmos.wallpaper.restore()` | Puts back the one yours replaced | Same |
| `atmos.clipboard.writeText(text)` / `writeImage(png)` | Copies, just after a click or key | Nothing |
| `atmos.shortcuts.list()` | Atmos's keyboard shortcuts, to show | Nothing |
| `atmos.midi.onMessage(fn)` / `inputs()` / `onInputsChange(fn)` | What MIDI keyboards play | `"midi"` in `browser` |
| `atmos.notifications.show({ title, body, silent })` | Experimental. Shows `title` on the taskbar with your plugin's name and icon (`body` once it's clicked, and a second click opens it), with a sound if the user turned that on (never with `silent: true`): clicking it calls `onClick`, or shows the plugin's panel when it has no click listener. Resolves `true` once shown | `"notifications"` in `browser` |

For sound, use an `<audio>` element. In `boot.js` it keeps playing whatever
opens and closes.

### Other plugins

| Call | What it does |
|---|---|
| `atmos.expose({ method() {} })` | From `boot.js`: methods others can call |
| `atmos.call('plugin:x', 'method', ...args)` | Calls one |
| `atmos.invoke('plugin:x', 'channel', ...args)` | Calls a handler in its `main.cjs` |
| `atmos.listen('plugin:x', 'channel', fn)` | Hears what its `main.cjs` sends |
| `atmos.config.get('plugin:x')` / `onChange('plugin:x', fn)` | Values it keeps and shares, or `null` when it isn't installed (SDK 1.31) |

Declare the other plugin in `invokes`. It also has to share what you're
calling ([section 7](#sharing-with-other-plugins)). Your own frames can call
each other without either.

### Cleaning up

Frames come and go, so clean up anything that outlives them:

| Call | What it does |
|---|---|
| `atmos.lifecycle.signal` | Aborts as the frame goes. Pass it to `fetch()` and `addEventListener` |
| `atmos.lifecycle.onCleanup(fn)` | Runs `fn` as the frame goes |
| `atmos.lifecycle.listen()`, `setTimeout()`, `setInterval()` | Undone for you |

Anything that subscribes returns a function that stops it:

```js
atmos.lifecycle.onCleanup(atmos.state.onChange(render));
```

### One engine, many views

For anything bigger than a small app, put the work in `boot.js` and let the
panels only show it:

- `boot.js` fetches, keeps the data and `emit()`s what changed.
- It `expose()`s a `snapshot()` for a panel that opens later.
- The panel calls `snapshot()` once, then follows the events.

Your frames can be in different windows, so only plain data crosses between
them. A `Blob` or a live object doesn't.

Give each run of the engine a random id and send it with every event. If a
panel sees a new id, the engine restarted, and it takes a new snapshot.

### Plugins with full access

A few calls are only for plugins outside the sandbox, and may change in a
minor version. They're marked `@firstParty` in the typings:

- `atmos.web`: web pages in a panel. This is Atmos Browser.
- `atmos.background()`: the `boot.js` window itself, for its live objects.
- `atmos.surface.onKey(fn)`: keys declared in `"keys"` on `boot`.
- `"runsIn"` on `boot`: `"window"` runs it in its panel's window, `"background"`
  apart from it.
- `atmos.surface.windowControls` and `setDragRegions()`: for a panel with
  `"titleBar": true`, whose own top row is its window's title bar.
- `atmos.legacy`: data from before plugins had frames.

`"isolation": "origin"` gives one storage of its own, which sandboxed
plugins always have.

## 5. Plugins for other plugins

A plugin can do something for others: one socket, one cache or one poller for
everyone, so it happens once. Do the work in `boot.js`, offer it with
`atmos.expose()` and events, and list it in `exports`
([section 7](#sharing-with-other-plugins)). It needs no window of its own.

If all you have is something the user sets, like a place or a favourite team,
you don't need `boot.js` at all: save it with `atmos.state` from your settings
page and share it as `config`. Think of it as a code block you can install:
other plugins read the values, and nothing of yours runs.

Until 2.0.30 these were called services. `service:<id>` still works where you
wrote it.

## 6. Main-process code

Only for what a frame can't do, such as running a program. A plugin with a
`main.cjs` has **full access**: it isn't sandboxed, and the approval says so
first. Most plugins don't need one.

To answer your frames it needs `"ipc": true`, in `plugin.json`:

```json
"permissions": { "ipc": true }
```

```js
module.exports = async context => {
  context.handle('read:value', async (event, key) => readValue(key));
};
```

```js
// In a frame:
const value = await atmos.invoke('plugin:my-plugin', 'read:value', 'key');
```

- It has 10 seconds to start. Register your handlers and return; do slow work
  after.
- If it throws, the plugin is off for the session and Settings says why.
- `context` has `handle()`, `send()`, `id`, `root`, and the Electron objects you
  declared.
- `event.callerFrame` is the frame that asked. End what it started when it's
  destroyed.
- Check every argument. Offer small jobs ("read this setting"), never "run
  anything".

It starts with Atmos, so changes need a restart.

## 7. Permissions and security

Everything a plugin uses goes in `permissions`, and the user sees it in
plain words before anything runs. `{}` means it needs nothing.

```json
"permissions": {
  "network": ["api.example.com", "*.example.org"],
  "browser": ["midi"],
  "invokes": ["plugin:tides"],
  "folders": "read"
}
```

| Key | Meaning |
|---|---|
| `network` | Hosts it can reach. `*.example.com` covers subdomains, `*` is any public host. No ports, paths, IP addresses or local names |
| `browser` | `geolocation`, `clipboard-read`, `notifications`, `media` (camera and microphone), `display-capture`, `midi`, `wasm`, `webrtc` |
| `invokes` | Other plugins it talks to: `plugin:<id>` |
| `folders` | `"read"` or `"write"`: folders the user picks |
| `node`, `electron`, `ipc`, `web` | Full access: what its `main.cjs` uses, and web pages |

A mistake here (an unknown key, a bad host) makes the block invalid and the
plugin won't load. Settings says why.

Copying, saving a file, fullscreen, pointer lock and playing sound need
nothing.

### Approval

Nothing installed runs until the user approves it in Settings → Plugins.

If any file changes, it's off until they approve it again. The exception is an
update signed with the same key that asks for nothing new, so **sign your
packages** and your users aren't asked every time.

Settings shows who made a plugin and whether it's signed. Only Atmos's
own keys can say it's Atmos.

### Sharing with other plugins

Nothing you make is reachable by others until you list it:

```json
"exports": {
  "methods": {
    "palette": { "with": "all", "description": "The sky's colours now, without your location" }
  },
  "events": { "changed": "all" },
  "ipc":    { "subscribe": "full" },
  "config": { "teams": "all" }
}
```

- `"all"` is every plugin. `"full"` is only those with full access.
- The description is shown to the user.
- `config` names values in your `atmos.state` others may read with
  `atmos.config`. Only those: the rest of your state stays yours.
- With no `exports` at all, plugins with full access can reach everything.
  Add one, even `{}`, to keep things private.

Be careful with what you pass on. If you can read the location and share a
method that returns it, every plugin can now read the location. Settings
warns the user about this.

### Publishing

```sh
npm run pack                          # unsigned
npm run pack -- --new-key ../my.pem   # the first time you sign: makes your key
npm run pack -- --key ../my.pem       # every time after
```

This writes `<id>-<version>.atmos`, `index.json` and your store pictures to
`dist/`. Attach all of it to a GitHub release of your repository. Atmos reads the latest one.

- Keep your key outside the repository and back it up. If you lose it, your
  next version looks like it came from someone else.
- Files starting with `.`, `node_modules`, `tests` and `dist` are left out.
- An id belongs to the repository it was first installed from.
- An id Atmos already uses can't be taken.

You can also send someone the `.atmos` file. They open it, and Atmos asks.

### How far the sandbox goes

It covers what a plugin can reach, not how much it uses. A frame can still
use a lot of CPU, and what it draws inside its own window is up to it.

A plugin with full access can do anything you can. Its declarations catch
mistakes, not bad intentions.

More in [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

## 8. Tools

`.atmos-sdk/` in your plugin has the typings, the manifest's schema, the
packer and a fake Atmos for tests. To update it from a newer Atmos:

```sh
npm run new:plugin -- ../weather --update-sdk
```

### Testing with a fake Atmos

The fake has the same calls as the real one, and refuses the same things:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeAtmos } from '../.atmos-sdk/testing/fake-atmos.mjs';
import manifest from '../plugin.json' with { type: 'json' };

test('shows the stars', async () => {
  const atmos = installFakeAtmos({
    manifest,
    fetch: { 'https://api.github.com/repos/o/r': { json: { stargazers_count: 42 } } },
  });
  const { loadStars } = await import('../src/stars.js');
  assert.equal(await loadStars(), 42);
  assert.equal(atmos.fake.requests.length, 1);
});
```

`manifest` is your `plugin.json`: its permissions, commands and taskbar slot.
Without it, the fake has none of them. You can also start it with `state`, `fetch`, `location`,
`appearance`, `wallpaper`, `plugin` and `surface`. Then `atmos.fake` lets a
test act as the user or as Atmos:

| | |
|---|---|
| `click()` | A click, so saving and copying are allowed. `click({ answer: null })` cancels the dialog |
| `chooseFromMenu(id)` | What the next menu picks |
| `runCommand(name, { args, value })` | Runs one of your commands |
| `setState()`, `setLocation()`, `emit()`, `send()` | Changes from outside |
| `handle()`, `exposeFor()` | Stands in for another plugin |
| `playMidi([0x90, 60, 100])` | Plays a note |
| `unload()` | The frame goes |
| `state`, `emitted`, `requests`, `menus`, `clipboard`, `saved`, `taskbarSlot` | What your code did |

If the fake and the real Atmos disagree, that's a bug in Atmos.

### Licence

The SDK is MIT, so your plugin can use any licence, closed and paid
included. Atmos itself is GPL-3.0: code you copy from it, other than the SDK
and the examples here, stays under that. See `EXTENSION-EXCEPTION.md`.

## 9. Checklist

Before you share one:

- [ ] It declares everything it uses, and nothing it doesn't
- [ ] `engines.atmos` is a version you've tried it on
- [ ] `npm test` passes
- [ ] It still works after a restart, and with its panel closed and reopened
- [ ] It looks right in a small window, and in light and dark themes
- [ ] Long-lived work is in `boot.js`
- [ ] It works, or says why not, without its optional dependencies
- [ ] It's signed

## 10. Compatibility

A new SDK 1.x normally only adds. `atmos.SDK_VERSION` says which one is running,
and `engines.atmos` keeps your plugin off an Atmos that's too old. If you
use something new, ask for the Atmos that has it:

| Atmos | SDK | New in it |
|---|---|---|
| 2.0.31 | 1.31 | `"starts": "when-asked"` for `boot.js`; `exports.config` and `atmos.config` |
| 2.0.30 | 1.30 | Taskbar slots: `tone`, `whenCaptured`, `onRightClick`; `plugin.json` (`extension.json` still works), `atmos.plugin` (`atmos.extension` still works), `plugin:<id>` for every plugin |
| 2.0.28 | 1.29 | Idle panels sleep; `atmos.surface.setBusy`, `"sleeps"` for `boot.js` |
| 2.0.20 | 1.27 | Taskbar slots with popups, pictures and clicks; `atmos.nowPlaying` |
| 2.0.15 | 1.24 | |

These have gone. A plugin that still asks for one installs, and the rest
of it runs:

| Gone | In SDK |
|---|---|
| Effects over your windows: `effect.js`, `"overlay"`, `atmos.surface.onWindows`, `setWindowArt` | 1.24 |
| `atmos.control` and its `"control"` permission | 1.28 |
| `atmos.bindings` | 1.25 |
| `atmos.ai` | 1.23 |
| Drawer panels, `atmos.files.onOpen`, resource providers | 1.19 |
| Sidebar widgets, `atmos.surface.setMenu` | 1.17 |
| `atmos.audio` | 1.16 |
| `atmos.surface.setBar` | 1.15 |

`"shortcut"`, `"tier"` and `"runtime"` in a manifest are accepted and mean
nothing now.
